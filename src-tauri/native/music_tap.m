// System-output tap for macOS 14.2+.
// The process tap and aggregate device are created only while the toggle is on.
// The IO callback publishes RMS, low-frequency energy, and a peak. It never
// writes samples anywhere, and it never logs: the realtime thread only touches
// atomics. The version gate is NSProcessInfo, not @available, and every 14.2
// symbol is resolved with dlsym / NSClassFromString so this file does not pull
// in compiler-rt's ___isPlatformVersionAtLeast.
//
// The aggregate follows the working Core Audio tap samples: the tap UUID goes
// in kAudioAggregateDeviceTapListKey (not the sub-device list), the main and
// clock devices are the default output, and tap auto-start is off so the IO
// proc actually runs. The exclude list is an AudioObjectID from
// kAudioHardwarePropertyTranslatePIDToProcessObject, never a raw pid.

#import <AudioToolbox/AudioToolbox.h>
#import <CoreAudio/CoreAudio.h>
#import <Foundation/Foundation.h>
#import <dlfcn.h>
#import <math.h>
#import <objc/message.h>
#import <objc/runtime.h>
#import <stdarg.h>
#import <stdatomic.h>
#import <stdio.h>
#import <string.h>
#import <unistd.h>

typedef struct {
  float rms;
  float bass;
  float peak;
  uint32_t seq;
} MusicTapMeters;

typedef OSStatus (*CreateTapFn)(id description, AudioObjectID *out_tap);
typedef OSStatus (*DestroyTapFn)(AudioObjectID tap);

static const float kWakePeak = 0.003f;

static CreateTapFn g_create_tap = NULL;
static DestroyTapFn g_destroy_tap = NULL;
static AudioDeviceIOProcID g_proc = NULL;
static AudioObjectID g_aggregate = 0;
static AudioObjectID g_tap = 0;
static void *g_tap_obj = NULL;
static OSStatus g_last_status = 0;
static int g_running = 0;
static int g_device_running = 0;

static _Atomic float g_rms = 0;
static _Atomic float g_bass = 0;
static _Atomic float g_peak = 0;
static _Atomic uint32_t g_seq = 0;
static _Atomic int g_sound = 0;
static _Atomic int g_cheap = 0;
static _Atomic uint32_t g_callbacks = 0;
static _Atomic int g_seen_buffers = 0;
static _Atomic int g_seen_ch0 = 0;
static _Atomic int g_seen_ch_last = 0;
static _Atomic int g_seen_bytes0 = 0;
static _Atomic float g_rate = 0;

static float g_lp = 0;
static float g_lp_alpha = 0.02f;
static int g_window = 960;
static float g_acc_sq = 0;
static float g_acc_bass_sq = 0;
static float g_acc_peak = 0;
static int g_acc_n = 0;
static int g_is_float = 1;
static int g_bytes_per_sample = 4;
static int g_channels = 2;
static int g_tap_channels = 2;
static int g_non_interleaved = 0;
static int g_layout_seen = 0;

static char g_detail[1600];
static int g_detail_len = 0;

static void note(const char *fmt, ...) {
  if (g_detail_len < 0 || g_detail_len >= (int)sizeof(g_detail) - 8) return;
  if (g_detail_len > 0 && g_detail[g_detail_len - 1] != '\n') {
    g_detail[g_detail_len++] = '\n';
    g_detail[g_detail_len] = '\0';
  }
  va_list ap;
  va_start(ap, fmt);
  int room = (int)sizeof(g_detail) - g_detail_len;
  int n = vsnprintf(g_detail + g_detail_len, (size_t)room, fmt, ap);
  va_end(ap);
  if (n < 0) return;
  if (n >= room) g_detail_len = (int)sizeof(g_detail) - 1;
  else g_detail_len += n;
}

static void note_status(const char *label, OSStatus st) {
  uint32_t u = (uint32_t)st;
  char four[5] = {(char)((u >> 24) & 0xff), (char)((u >> 16) & 0xff), (char)((u >> 8) & 0xff), (char)(u & 0xff), 0};
  int printable = 1;
  for (int i = 0; i < 4; i++) {
    if (four[i] < 32 || four[i] > 126) printable = 0;
  }
  if (st != noErr && printable) note("%s=%d '%s'", label, (int)st, four);
  else note("%s=%d", label, (int)st);
}

static BOOL macos_14_2_or_newer(void) {
  NSOperatingSystemVersion need = {14, 2, 0};
  return [[NSProcessInfo processInfo] isOperatingSystemAtLeastVersion:need];
}

static Class tap_description_class(void) {
  return NSClassFromString(@"CATapDescription");
}

static BOOL load_tap_syms(void) {
  if (g_create_tap && g_destroy_tap) return YES;
  // dlsym, not a direct call. A direct reference to these 14.2 functions
  // would be a hard link, and an availability guard would call compiler-rt.
  g_create_tap = (CreateTapFn)dlsym(RTLD_DEFAULT, "AudioHardwareCreateProcessTap");
  g_destroy_tap = (DestroyTapFn)dlsym(RTLD_DEFAULT, "AudioHardwareDestroyProcessTap");
  return g_create_tap != NULL && g_destroy_tap != NULL;
}

static NSString *cf_key(const char *symbol, int *ok) {
  CFStringRef *slot = (CFStringRef *)dlsym(RTLD_DEFAULT, symbol);
  if (slot && *slot) return (__bridge NSString *)(*slot);
  note("missing symbol %s", symbol);
  if (ok) *ok = 0;
  return nil;
}

static void publish_window(void) {
  if (g_acc_n <= 0) return;
  float rms = sqrtf(g_acc_sq / (float)g_acc_n);
  float bass = sqrtf(g_acc_bass_sq / (float)g_acc_n);
  atomic_store_explicit(&g_rms, rms, memory_order_relaxed);
  atomic_store_explicit(&g_bass, bass, memory_order_relaxed);
  atomic_store_explicit(&g_peak, g_acc_peak, memory_order_relaxed);
  atomic_fetch_add_explicit(&g_seq, 1, memory_order_release);
  g_acc_sq = 0;
  g_acc_bass_sq = 0;
  g_acc_peak = 0;
  g_acc_n = 0;
}

static float sample_as_float(const void *base, int index) {
  if (!base) return 0;
  if (g_is_float) {
    return ((const float *)base)[index];
  }
  if (g_bytes_per_sample == 2) {
    return (float)((const int16_t *)base)[index] / 32768.0f;
  }
  if (g_bytes_per_sample == 4) {
    return (float)((const int32_t *)base)[index] / 2147483648.0f;
  }
  return 0;
}

static int accumulate(float mono) {
  if (!isfinite(mono)) return 0;
  if (mono > 1.0f) mono = 1.0f;
  if (mono < -1.0f) mono = -1.0f;
  float abs_s = fabsf(mono);
  const int cheap = atomic_load_explicit(&g_cheap, memory_order_relaxed);
  if (cheap) {
    if (abs_s > kWakePeak) {
      atomic_store_explicit(&g_sound, 1, memory_order_relaxed);
      atomic_store_explicit(&g_peak, abs_s, memory_order_relaxed);
      return 1;
    }
    return 0;
  }
  if (abs_s > g_acc_peak) g_acc_peak = abs_s;
  g_lp += g_lp_alpha * (mono - g_lp);
  g_acc_sq += mono * mono;
  g_acc_bass_sq += g_lp * g_lp;
  g_acc_n += 1;
  if (g_acc_n >= g_window) publish_window();
  return 0;
}

static void note_layout_once(const AudioBufferList *input) {
  if (g_layout_seen || !input || input->mNumberBuffers == 0) return;
  g_layout_seen = 1;
  const AudioBuffer *first = &input->mBuffers[0];
  const AudioBuffer *last = &input->mBuffers[input->mNumberBuffers - 1];
  atomic_store_explicit(&g_seen_buffers, (int)input->mNumberBuffers, memory_order_relaxed);
  atomic_store_explicit(&g_seen_ch0, (int)first->mNumberChannels, memory_order_relaxed);
  atomic_store_explicit(&g_seen_bytes0, (int)first->mDataByteSize, memory_order_relaxed);
  atomic_store_explicit(&g_seen_ch_last, (int)last->mNumberChannels, memory_order_relaxed);
  // Trust the buffer list over the property when they disagree. A planar tap is
  // several 1-channel buffers; an interleaved tap is one multi-channel buffer.
  if (input->mNumberBuffers > 1 && first->mNumberChannels <= 1 && last->mNumberChannels <= 1) {
    g_non_interleaved = 1;
  } else if (last->mNumberChannels >= 2) {
    g_non_interleaved = 0;
  }
}

static void consume_interleaved(const AudioBuffer *buffer) {
  if (!buffer->mData || buffer->mDataByteSize == 0) return;
  int chs = buffer->mNumberChannels > 0 ? (int)buffer->mNumberChannels : g_channels;
  if (chs < 1) chs = 1;
  int frames = (int)(buffer->mDataByteSize / (UInt32)(g_bytes_per_sample * chs));
  for (int i = 0; i < frames; i++) {
    float mono = 0;
    for (int c = 0; c < chs; c++) mono += sample_as_float(buffer->mData, i * chs + c);
    mono /= (float)chs;
    if (accumulate(mono)) return;
  }
}

static void consume_planar(const AudioBufferList *input, UInt32 start) {
  UInt32 nbuf = input->mNumberBuffers - start;
  if (nbuf > 8) nbuf = 8;
  const AudioBuffer *bufs[8];
  int frames = 0x7fffffff;
  UInt32 used = 0;
  for (UInt32 i = 0; i < nbuf; i++) {
    const AudioBuffer *buf = &input->mBuffers[start + i];
    if (!buf->mData || buf->mDataByteSize == 0) continue;
    bufs[used++] = buf;
    int f = (int)(buf->mDataByteSize / (UInt32)g_bytes_per_sample);
    if (f < frames) frames = f;
  }
  if (used == 0 || frames == 0x7fffffff || frames <= 0) return;
  for (int i = 0; i < frames; i++) {
    float mono = 0;
    for (UInt32 c = 0; c < used; c++) mono += sample_as_float(bufs[c]->mData, i);
    mono /= (float)used;
    if (accumulate(mono)) return;
  }
}

static void consume_input(const AudioBufferList *input) {
  if (!input || input->mNumberBuffers == 0) return;
  uint32_t n = atomic_fetch_add_explicit(&g_callbacks, 1, memory_order_relaxed) + 1;
  // The first buffers after start can be stale HAL memory, not the tap.
  if (n <= 2) return;
  note_layout_once(input);
  UInt32 count = input->mNumberBuffers;
  int tap_ch = g_tap_channels > 0 ? g_tap_channels : 2;
  if (g_non_interleaved) {
    UInt32 start = 0;
    // Device inputs come first. The tap is the trailing planar group.
    if (count > (UInt32)tap_ch) start = count - (UInt32)tap_ch;
    consume_planar(input, start);
    return;
  }
  // Interleaved: one buffer holds the tap. When a device input precedes it,
  // that tap buffer is the last one, not buffer 0.
  consume_interleaved(&input->mBuffers[count - 1]);
}

static OSStatus music_io(AudioObjectID device, const AudioTimeStamp *now,
                         const AudioBufferList *input, const AudioTimeStamp *in_time,
                         AudioBufferList *output, const AudioTimeStamp *out_time, void *client) {
  (void)device;
  (void)now;
  (void)in_time;
  (void)out_time;
  (void)client;
  if (output) {
    for (UInt32 i = 0; i < output->mNumberBuffers; i++) {
      if (output->mBuffers[i].mData && output->mBuffers[i].mDataByteSize > 0) {
        memset(output->mBuffers[i].mData, 0, output->mBuffers[i].mDataByteSize);
      }
    }
  }
  consume_input(input);
  return noErr;
}

static void reset_meters(void) {
  g_lp = 0;
  g_acc_sq = 0;
  g_acc_bass_sq = 0;
  g_acc_peak = 0;
  g_acc_n = 0;
  g_layout_seen = 0;
  atomic_store_explicit(&g_rms, 0, memory_order_relaxed);
  atomic_store_explicit(&g_bass, 0, memory_order_relaxed);
  atomic_store_explicit(&g_peak, 0, memory_order_relaxed);
  atomic_store_explicit(&g_sound, 0, memory_order_relaxed);
  atomic_store_explicit(&g_cheap, 0, memory_order_relaxed);
  atomic_store_explicit(&g_callbacks, 0, memory_order_relaxed);
  atomic_store_explicit(&g_seen_buffers, 0, memory_order_relaxed);
  atomic_store_explicit(&g_seen_ch0, 0, memory_order_relaxed);
  atomic_store_explicit(&g_seen_ch_last, 0, memory_order_relaxed);
  atomic_store_explicit(&g_seen_bytes0, 0, memory_order_relaxed);
  atomic_store_explicit(&g_seq, 0, memory_order_relaxed);
}

static void destroy_graph(void) {
  if (g_aggregate && g_proc) {
    AudioDeviceStop(g_aggregate, g_proc);
    AudioDeviceDestroyIOProcID(g_aggregate, g_proc);
  }
  g_proc = NULL;
  if (g_aggregate) {
    AudioHardwareDestroyAggregateDevice(g_aggregate);
    g_aggregate = 0;
  }
  if (g_tap && g_destroy_tap) {
    g_destroy_tap(g_tap);
  }
  g_tap = 0;
  if (g_tap_obj) {
    CFRelease(g_tap_obj);
    g_tap_obj = NULL;
  }
  g_running = 0;
  g_device_running = 0;
  reset_meters();
}

static void note_format(const char *label, const AudioStreamBasicDescription *fmt) {
  note("%s rate=%.0f ch=%u bits=%u flags=0x%x", label, fmt->mSampleRate, fmt->mChannelsPerFrame,
       fmt->mBitsPerChannel, fmt->mFormatFlags);
}

static int read_asbd(AudioObjectID obj, AudioObjectPropertySelector sel, AudioObjectPropertyScope scope,
                     AudioStreamBasicDescription *out, OSStatus *status) {
  AudioObjectPropertyAddress addr = {sel, scope, 0};
  memset(out, 0, sizeof(*out));
  UInt32 size = sizeof(*out);
  OSStatus st = AudioObjectGetPropertyData(obj, &addr, 0, NULL, &size, out);
  if (status) *status = st;
  return st == noErr;
}

static void apply_format(const AudioStreamBasicDescription *fmt, double rate) {
  g_channels = (int)fmt->mChannelsPerFrame;
  if (g_channels < 1) g_channels = 2;
  g_is_float = (fmt->mFormatFlags & kAudioFormatFlagIsFloat) != 0;
  g_bytes_per_sample = (int)(fmt->mBitsPerChannel / 8);
  if (g_bytes_per_sample != 2 && g_bytes_per_sample != 4) g_bytes_per_sample = 4;
  g_non_interleaved = (fmt->mFormatFlags & kAudioFormatFlagIsNonInterleaved) != 0;
  if (rate < 8000) rate = fmt->mSampleRate > 0 ? fmt->mSampleRate : 48000.0;
  g_window = (int)(rate * 0.020);
  if (g_window < 64) g_window = 64;
  float fc = 120.0f;
  g_lp_alpha = 1.0f - expf(-2.0f * (float)M_PI * fc / (float)rate);
  atomic_store_explicit(&g_rate, (float)rate, memory_order_relaxed);
  note("parser float=%d bytes=%d ch=%d planar=%d window=%d rate=%.0f", g_is_float, g_bytes_per_sample,
       g_channels, g_non_interleaved, g_window, rate);
}

static NSString *default_output_uid(OSStatus *status) {
  AudioObjectPropertyAddress addr = {kAudioHardwarePropertyDefaultOutputDevice, kAudioObjectPropertyScopeGlobal, 0};
  AudioDeviceID device = kAudioObjectUnknown;
  UInt32 size = sizeof(device);
  OSStatus st = AudioObjectGetPropertyData(kAudioObjectSystemObject, &addr, 0, NULL, &size, &device);
  if (st != noErr || device == kAudioObjectUnknown) {
    if (status) *status = st != noErr ? st : -1;
    note("default output missing");
    note_status("defaultOutput", st);
    return nil;
  }
  AudioObjectPropertyAddress uid_addr = {kAudioDevicePropertyDeviceUID, kAudioObjectPropertyScopeGlobal, 0};
  CFStringRef uid = NULL;
  size = sizeof(uid);
  st = AudioObjectGetPropertyData(device, &uid_addr, 0, NULL, &size, &uid);
  if (status) *status = st;
  if (st != noErr || !uid) {
    note_status("outputUID", st);
    return nil;
  }
  NSString *text = (__bridge_transfer NSString *)uid;
  note("outputUID=%s device=%u", text.UTF8String, (unsigned)device);
  return text;
}

static AudioObjectID process_object_for_pid(pid_t pid, OSStatus *status) {
  AudioObjectPropertyAddress addr = {
      kAudioHardwarePropertyTranslatePIDToProcessObject, kAudioObjectPropertyScopeGlobal, 0};
  AudioObjectID obj = kAudioObjectUnknown;
  UInt32 size = sizeof(obj);
  OSStatus st = AudioObjectGetPropertyData(kAudioObjectSystemObject, &addr, sizeof(pid), &pid, &size, &obj);
  if (status) *status = st;
  note("pid=%d processObject=%u", (int)pid, (unsigned)obj);
  note_status("translatePID", st);
  if (st != noErr || obj == kAudioObjectUnknown) return kAudioObjectUnknown;
  return obj;
}

int music_tap_available(void) {
  if (!macos_14_2_or_newer()) return 0;
  Class cls = tap_description_class();
  if (!cls) return 0;
  if (![cls instancesRespondToSelector:sel_registerName("initStereoGlobalTapButExcludeProcesses:")]) return 0;
  if (!load_tap_syms()) return 0;
  CFStringRef *tap_list = (CFStringRef *)dlsym(RTLD_DEFAULT, "kAudioAggregateDeviceTapListKey");
  CFStringRef *sub_tap = (CFStringRef *)dlsym(RTLD_DEFAULT, "kAudioSubTapUIDKey");
  return tap_list && *tap_list && sub_tap && *sub_tap ? 1 : 0;
}

int music_tap_last_status(void) { return (int)g_last_status; }

uint32_t music_tap_callbacks(void) { return atomic_load_explicit(&g_callbacks, memory_order_relaxed); }

int music_tap_device_running(void) { return g_device_running; }

float music_tap_rate(void) { return atomic_load_explicit(&g_rate, memory_order_relaxed); }

int music_tap_seen_buffers(void) { return atomic_load_explicit(&g_seen_buffers, memory_order_relaxed); }

int music_tap_seen_ch0(void) { return atomic_load_explicit(&g_seen_ch0, memory_order_relaxed); }

int music_tap_seen_ch_last(void) { return atomic_load_explicit(&g_seen_ch_last, memory_order_relaxed); }

int music_tap_seen_bytes0(void) { return atomic_load_explicit(&g_seen_bytes0, memory_order_relaxed); }

void music_tap_copy_detail(char *buf, int cap) {
  if (!buf || cap <= 0) return;
  int n = g_detail_len;
  if (n < 0) n = 0;
  if (n >= cap) n = cap - 1;
  memcpy(buf, g_detail, (size_t)n);
  buf[n] = '\0';
}

void music_tap_set_cheap(int cheap) {
  atomic_store_explicit(&g_cheap, cheap ? 1 : 0, memory_order_relaxed);
  if (!cheap) atomic_store_explicit(&g_sound, 0, memory_order_relaxed);
}

int music_tap_take_sound(void) { return atomic_exchange_explicit(&g_sound, 0, memory_order_relaxed); }

void music_tap_read(MusicTapMeters *out) {
  if (!out) return;
  uint32_t a = atomic_load_explicit(&g_seq, memory_order_acquire);
  out->rms = atomic_load_explicit(&g_rms, memory_order_relaxed);
  out->bass = atomic_load_explicit(&g_bass, memory_order_relaxed);
  out->peak = atomic_load_explicit(&g_peak, memory_order_relaxed);
  uint32_t b = atomic_load_explicit(&g_seq, memory_order_acquire);
  out->seq = b;
  if (a != b) {
    out->rms = atomic_load_explicit(&g_rms, memory_order_relaxed);
    out->bass = atomic_load_explicit(&g_bass, memory_order_relaxed);
    out->peak = atomic_load_explicit(&g_peak, memory_order_relaxed);
    out->seq = atomic_load_explicit(&g_seq, memory_order_acquire);
  }
}

void music_tap_stop(void) { destroy_graph(); }

int music_tap_start(void) {
  g_detail_len = 0;
  g_detail[0] = '\0';
  g_last_status = 0;
  destroy_graph();
  note("os14_2=%d", macos_14_2_or_newer() ? 1 : 0);
  if (!music_tap_available()) {
    note("unavailable createTap=%d class=%d", g_create_tap != NULL, tap_description_class() != Nil);
    return -1;
  }

  @autoreleasepool {
    OSStatus pid_status = noErr;
    AudioObjectID self_obj = process_object_for_pid(getpid(), &pid_status);
    NSArray *exclude = self_obj != kAudioObjectUnknown ? @[ @(self_obj) ] : @[];
    if (self_obj == kAudioObjectUnknown) note("exclude list empty; refusing to pass a raw pid");

    Class cls = tap_description_class();
    SEL init_sel = sel_registerName("initStereoGlobalTapButExcludeProcesses:");
    id allocated = ((id(*)(id, SEL))objc_msgSend)((id)cls, sel_registerName("alloc"));
    id tap = ((id(*)(id, SEL, id))objc_msgSend)(allocated, init_sel, exclude);
    if (!tap) {
      g_last_status = pid_status != noErr ? pid_status : -2;
      note("CATapDescription init returned nil");
      note_status("init", g_last_status);
      return -2;
    }
    if ([tap respondsToSelector:sel_registerName("setName:")]) {
      ((void (*)(id, SEL, id))objc_msgSend)(tap, sel_registerName("setName:"), @"KuroCat Music");
    }
    // CATapUnmuted: the user's music keeps playing through the speakers.
    if ([tap respondsToSelector:sel_registerName("setMuteBehavior:")]) {
      ((void (*)(id, SEL, NSInteger))objc_msgSend)(tap, sel_registerName("setMuteBehavior:"), (NSInteger)0);
    }
    if ([tap respondsToSelector:sel_registerName("setPrivate:")]) {
      ((void (*)(id, SEL, BOOL))objc_msgSend)(tap, sel_registerName("setPrivate:"), YES);
    }
    if ([tap respondsToSelector:sel_registerName("setUUID:")] &&
        [tap respondsToSelector:sel_registerName("UUID")]) {
      id existing = ((id(*)(id, SEL))objc_msgSend)(tap, sel_registerName("UUID"));
      if (!existing) {
        ((void (*)(id, SEL, id))objc_msgSend)(tap, sel_registerName("setUUID:"), [NSUUID UUID]);
      }
    }

    NSString *tap_uid = nil;
    if ([tap respondsToSelector:sel_registerName("UUID")]) {
      id uuid = ((id(*)(id, SEL))objc_msgSend)(tap, sel_registerName("UUID"));
      if (uuid && [uuid respondsToSelector:sel_registerName("UUIDString")]) {
        tap_uid = ((id(*)(id, SEL))objc_msgSend)(uuid, sel_registerName("UUIDString"));
      }
    }
    if (tap_uid.length == 0) {
      g_last_status = -3;
      note("tap UUID missing");
      return -3;
    }
    note("tapUUID=%s", tap_uid.UTF8String);

    AudioObjectID tap_id = kAudioObjectUnknown;
    OSStatus st = g_create_tap(tap, &tap_id);
    g_last_status = st;
    note_status("createProcessTap", st);
    if (st != noErr || tap_id == kAudioObjectUnknown) return -4;
    g_tap = tap_id;
    g_tap_obj = (__bridge_retained void *)tap;
    note("tapID=%u", (unsigned)tap_id);

    NSString *output_uid = default_output_uid(&st);
    g_last_status = st;
    if (output_uid.length == 0) return -9;

    int keys_ok = 1;
    NSString *name_key = cf_key("kAudioAggregateDeviceNameKey", &keys_ok);
    NSString *uid_key = cf_key("kAudioAggregateDeviceUIDKey", &keys_ok);
    NSString *main_key = cf_key("kAudioAggregateDeviceMainSubDeviceKey", &keys_ok);
    NSString *private_key = cf_key("kAudioAggregateDeviceIsPrivateKey", &keys_ok);
    NSString *stacked_key = cf_key("kAudioAggregateDeviceIsStackedKey", &keys_ok);
    NSString *auto_key = cf_key("kAudioAggregateDeviceTapAutoStartKey", &keys_ok);
    NSString *tap_list_key = cf_key("kAudioAggregateDeviceTapListKey", &keys_ok);
    NSString *sub_list_key = cf_key("kAudioAggregateDeviceSubDeviceListKey", &keys_ok);
    NSString *clock_key = cf_key("kAudioAggregateDeviceClockDeviceKey", NULL);
    NSString *sub_tap_uid = cf_key("kAudioSubTapUIDKey", &keys_ok);
    NSString *sub_drift = cf_key("kAudioSubTapDriftCompensationKey", &keys_ok);
    NSString *sub_dev_uid = cf_key("kAudioSubDeviceUIDKey", &keys_ok);
    if (!keys_ok || !name_key || !uid_key || !main_key || !private_key || !stacked_key || !auto_key ||
        !tap_list_key || !sub_list_key || !sub_tap_uid || !sub_drift || !sub_dev_uid) {
      g_last_status = -9;
      destroy_graph();
      return -9;
    }

    NSString *agg_uid = [[NSUUID UUID] UUIDString];
    // Auto-start must be NO. YES returns noErr and then never calls the IO proc
    // unless some other client is already running the device.
    NSMutableDictionary *props = [@{
      name_key : @"KuroCat Music Tap",
      uid_key : agg_uid,
      main_key : output_uid,
      private_key : @YES,
      stacked_key : @NO,
      auto_key : @NO,
      sub_list_key : @[ @{sub_dev_uid : output_uid} ],
      tap_list_key : @[ @{sub_tap_uid : tap_uid, sub_drift : @YES} ],
    } mutableCopy];
    if (clock_key) props[clock_key] = output_uid;
    note("aggregate autoStart=0 tapList=1 subDevice=1 clock=%d", clock_key != nil);

    AudioObjectID aggregate = kAudioObjectUnknown;
    st = AudioHardwareCreateAggregateDevice((__bridge CFDictionaryRef)props, &aggregate);
    g_last_status = st;
    note_status("createAggregate", st);
    if (st != noErr || aggregate == kAudioObjectUnknown) {
      destroy_graph();
      return -5;
    }
    g_aggregate = aggregate;
    note("aggregateID=%u", (unsigned)aggregate);

    AudioStreamBasicDescription tap_fmt;
    AudioStreamBasicDescription agg_fmt;
    OSStatus tap_fmt_st = noErr;
    OSStatus agg_fmt_st = noErr;
    int have_tap_fmt = read_asbd(tap_id, kAudioTapPropertyFormat, kAudioObjectPropertyScopeGlobal, &tap_fmt, &tap_fmt_st);
    int have_agg_fmt =
        read_asbd(aggregate, kAudioDevicePropertyStreamFormat, kAudioObjectPropertyScopeInput, &agg_fmt, &agg_fmt_st);
    if (have_tap_fmt) note_format("tapFormat", &tap_fmt);
    else note_status("tapFormat", tap_fmt_st);
    if (have_agg_fmt) note_format("aggFormat", &agg_fmt);
    else note_status("aggFormat", agg_fmt_st);

    const AudioStreamBasicDescription *layout = have_agg_fmt && agg_fmt.mChannelsPerFrame > 0 ? &agg_fmt : &tap_fmt;
    if ((!have_tap_fmt && !have_agg_fmt) || layout->mChannelsPerFrame < 1) {
      g_last_status = agg_fmt_st != noErr ? agg_fmt_st : -6;
      destroy_graph();
      return -6;
    }
    g_tap_channels = have_tap_fmt && tap_fmt.mChannelsPerFrame > 0 ? (int)tap_fmt.mChannelsPerFrame : 2;
    double rate = have_agg_fmt && agg_fmt.mSampleRate >= 8000
                      ? agg_fmt.mSampleRate
                      : (tap_fmt.mSampleRate >= 8000 ? tap_fmt.mSampleRate : 48000.0);
    apply_format(layout, rate);
    reset_meters();

    st = AudioDeviceCreateIOProcID(aggregate, music_io, NULL, &g_proc);
    g_last_status = st;
    note_status("createIOProc", st);
    if (st != noErr || !g_proc) {
      destroy_graph();
      return -7;
    }
    st = AudioDeviceStart(aggregate, g_proc);
    g_last_status = st;
    note_status("deviceStart", st);
    if (st != noErr) {
      destroy_graph();
      return -8;
    }

    UInt32 running = 0;
    UInt32 size = sizeof(running);
    AudioObjectPropertyAddress run_addr = {kAudioDevicePropertyDeviceIsRunning, kAudioObjectPropertyScopeGlobal, 0};
    OSStatus run_st = AudioObjectGetPropertyData(aggregate, &run_addr, 0, NULL, &size, &running);
    g_device_running = running ? 1 : 0;
    g_running = 1;
    note("deviceIsRunning=%u session=%d", (unsigned)running, g_running);
    note_status("deviceIsRunningStatus", run_st);
    return 0;
  }
}
