// System-output tap for macOS 14.2+.
// The process tap and aggregate device are created only while the toggle is on.
// The IO callback publishes RMS and low-frequency energy. It never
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
#import <CoreAudio/AudioHardwareTapping.h>
#import <Foundation/Foundation.h>
#import <dlfcn.h>
#import <math.h>
#import <objc/message.h>
#import <objc/runtime.h>
#import <stdatomic.h>
#import <string.h>
#import <unistd.h>

typedef struct {
  float rms;
  float bass;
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
static AudioDeviceID g_output = kAudioObjectUnknown;
static const AudioObjectPropertyAddress kDefaultOutput = {
    kAudioHardwarePropertyDefaultOutputDevice, kAudioObjectPropertyScopeGlobal, 0};
static _Atomic int g_route_changed = 0;
static BOOL g_watching_route = NO;
static void *g_tap_obj = NULL;

static _Atomic float g_rms = 0;
static _Atomic float g_bass = 0;
static _Atomic uint32_t g_seq = 0;
static _Atomic int g_sound = 0;
static _Atomic int g_cheap = 0;
static _Atomic uint32_t g_callbacks = 0;

static float g_lp = 0;
static float g_lp_alpha = 0.02f;
static int g_window = 960;
static float g_acc_sq = 0;
static float g_acc_bass_sq = 0;
static int g_acc_n = 0;
static int g_is_float = 1;
static int g_bytes_per_sample = 4;
static int g_channels = 2;
static int g_tap_channels = 2;
static int g_non_interleaved = 0;
static int g_layout_seen = 0;

static BOOL macos_14_2_or_newer(void) {
  // Numeric comparison. macOS 15, 26, and 27 are all newer than 14.2.
  NSOperatingSystemVersion v = [[NSProcessInfo processInfo] operatingSystemVersion];
  if (v.majorVersion > 14) return YES;
  if (v.majorVersion < 14) return NO;
  if (v.minorVersion > 2) return YES;
  if (v.minorVersion < 2) return NO;
  return YES;
}

static void *g_coreaudio = NULL;
static void *g_audiotoolbox = NULL;

static void ensure_frameworks(void) {
  static int done = 0;
  if (done) return;
  done = 1;
  g_coreaudio = dlopen("/System/Library/Frameworks/CoreAudio.framework/CoreAudio", RTLD_LAZY | RTLD_GLOBAL);
  g_audiotoolbox = dlopen("/System/Library/Frameworks/AudioToolbox.framework/AudioToolbox", RTLD_LAZY | RTLD_GLOBAL);
}

static void *find_symbol(const char *name) {
  ensure_frameworks();
  void *sym = dlsym(RTLD_DEFAULT, name);
  if (!sym && g_coreaudio) {
    sym = dlsym(g_coreaudio, name);
  }
  if (!sym && g_audiotoolbox) {
    sym = dlsym(g_audiotoolbox, name);
  }
  return sym;
}

static Class tap_description_class(void) {
  ensure_frameworks();
  Class cls = NSClassFromString(@"CATapDescription");
  return cls;
}

static BOOL load_tap_syms(void) {
  if (g_create_tap && g_destroy_tap) return YES;
  void *create = find_symbol("AudioHardwareCreateProcessTap");
  void *destroy = find_symbol("AudioHardwareDestroyProcessTap");
  // Dyld binds these weakly because the deployment target is 10.15. A NULL
  // function pointer is the runtime check; this is not @available.
  if (!create && AudioHardwareCreateProcessTap != NULL) {
    create = (void *)AudioHardwareCreateProcessTap;
  }
  if (!destroy && AudioHardwareDestroyProcessTap != NULL) {
    destroy = (void *)AudioHardwareDestroyProcessTap;
  }
  g_create_tap = (CreateTapFn)create;
  g_destroy_tap = (DestroyTapFn)destroy;
  return g_create_tap != NULL && g_destroy_tap != NULL;
}

static void publish_window(void) {
  if (g_acc_n <= 0) return;
  float rms = sqrtf(g_acc_sq / (float)g_acc_n);
  float bass = sqrtf(g_acc_bass_sq / (float)g_acc_n);
  atomic_store_explicit(&g_rms, rms, memory_order_relaxed);
  atomic_store_explicit(&g_bass, bass, memory_order_relaxed);
  atomic_fetch_add_explicit(&g_seq, 1, memory_order_release);
  g_acc_sq = 0;
  g_acc_bass_sq = 0;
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

static int accumulate(float mono, int cheap) {
  if (!isfinite(mono)) return 0;
  if (mono > 1.0f) mono = 1.0f;
  if (mono < -1.0f) mono = -1.0f;
  if (cheap) {
    if (fabsf(mono) > kWakePeak) {
      atomic_store_explicit(&g_sound, 1, memory_order_relaxed);
      return 1;
    }
    return 0;
  }
  g_lp += g_lp_alpha * (mono - g_lp);
  g_acc_sq += mono * mono;
  g_acc_bass_sq += g_lp * g_lp;
  g_acc_n += 1;
  if (g_acc_n >= g_window) publish_window();
  return 0;
}

static void detect_layout_once(const AudioBufferList *input) {
  if (g_layout_seen || !input || input->mNumberBuffers == 0) return;
  g_layout_seen = 1;
  const AudioBuffer *first = &input->mBuffers[0];
  const AudioBuffer *last = &input->mBuffers[input->mNumberBuffers - 1];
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
  const int cheap = atomic_load_explicit(&g_cheap, memory_order_relaxed);
  for (int i = 0; i < frames; i++) {
    float mono = 0;
    for (int c = 0; c < chs; c++) mono += sample_as_float(buffer->mData, i * chs + c);
    mono /= (float)chs;
    if (accumulate(mono, cheap)) return;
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
  const int cheap = atomic_load_explicit(&g_cheap, memory_order_relaxed);
  for (int i = 0; i < frames; i++) {
    float mono = 0;
    for (UInt32 c = 0; c < used; c++) mono += sample_as_float(bufs[c]->mData, i);
    mono /= (float)used;
    if (accumulate(mono, cheap)) return;
  }
}

static void consume_input(const AudioBufferList *input) {
  if (!input || input->mNumberBuffers == 0) return;
  uint32_t n = atomic_fetch_add_explicit(&g_callbacks, 1, memory_order_relaxed) + 1;
  // The first buffers after start can be stale HAL memory, not the tap.
  if (n <= 2) return;
  detect_layout_once(input);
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
  g_acc_n = 0;
  g_layout_seen = 0;
  atomic_store_explicit(&g_rms, 0, memory_order_relaxed);
  atomic_store_explicit(&g_bass, 0, memory_order_relaxed);
  atomic_store_explicit(&g_sound, 0, memory_order_relaxed);
  atomic_store_explicit(&g_cheap, 0, memory_order_relaxed);
  atomic_store_explicit(&g_callbacks, 0, memory_order_relaxed);
  atomic_store_explicit(&g_seq, 0, memory_order_relaxed);
}

static OSStatus output_changed(AudioObjectID object, UInt32 count,
                               const AudioObjectPropertyAddress addresses[], void *context) {
  for (UInt32 i = 0; i < count; i++) {
    if (addresses[i].mSelector == kAudioHardwarePropertyDefaultOutputDevice) {
      atomic_store_explicit(&g_route_changed, 1, memory_order_relaxed);
      break;
    }
  }
  return noErr;
}

static void destroy_graph(void) {
  if (g_watching_route) {
    AudioObjectRemovePropertyListener(kAudioObjectSystemObject, &kDefaultOutput, output_changed, NULL);
    g_watching_route = NO;
  }
  g_output = kAudioObjectUnknown;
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
  reset_meters();
}

static int read_asbd(AudioObjectID obj, AudioObjectPropertySelector sel, AudioObjectPropertyScope scope,
                     AudioStreamBasicDescription *out) {
  AudioObjectPropertyAddress addr = {sel, scope, 0};
  memset(out, 0, sizeof(*out));
  UInt32 size = sizeof(*out);
  OSStatus st = AudioObjectGetPropertyData(obj, &addr, 0, NULL, &size, out);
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

}

static AudioDeviceID default_output(void) {
  AudioDeviceID device = kAudioObjectUnknown;
  UInt32 size = sizeof(device);
  OSStatus st = AudioObjectGetPropertyData(kAudioObjectSystemObject, &kDefaultOutput, 0, NULL, &size, &device);
  return st == noErr ? device : kAudioObjectUnknown;
}

// Checked by the analysis worker even while silent. The notification also
// catches an A -> B -> A switch between checks that ends on the same device.
int music_tap_route_changed(void) {
  return atomic_load_explicit(&g_route_changed, memory_order_relaxed) || default_output() != g_output;
}

static NSString *output_uid_for_device(AudioDeviceID device) {
  if (device == kAudioObjectUnknown) return nil;
  AudioObjectPropertyAddress uid_addr = {kAudioDevicePropertyDeviceUID, kAudioObjectPropertyScopeGlobal, 0};
  CFStringRef uid = NULL;
  UInt32 size = sizeof(uid);
  OSStatus st = AudioObjectGetPropertyData(device, &uid_addr, 0, NULL, &size, &uid);
  if (st != noErr || !uid) {
    return nil;
  }
  NSString *text = (__bridge_transfer NSString *)uid;
  return text;
}

static AudioObjectID process_object_for_pid(pid_t pid) {
  AudioObjectPropertyAddress addr = {
      kAudioHardwarePropertyTranslatePIDToProcessObject, kAudioObjectPropertyScopeGlobal, 0};
  AudioObjectID obj = kAudioObjectUnknown;
  UInt32 size = sizeof(obj);
  OSStatus st = AudioObjectGetPropertyData(kAudioObjectSystemObject, &addr, sizeof(pid), &pid, &size, &obj);
  if (st != noErr || obj == kAudioObjectUnknown) return kAudioObjectUnknown;
  return obj;
}

int music_tap_available(void) {
  // The toggle is enabled on every macOS >= 14.2. Symbol lookup happens in
  // music_tap_start; a missing symbol must not grey the control.
  return macos_14_2_or_newer() ? 1 : 0;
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
  uint32_t b = atomic_load_explicit(&g_seq, memory_order_acquire);
  out->seq = b;
  if (a != b) {
    out->rms = atomic_load_explicit(&g_rms, memory_order_relaxed);
    out->bass = atomic_load_explicit(&g_bass, memory_order_relaxed);
    out->seq = atomic_load_explicit(&g_seq, memory_order_acquire);
  }
}

void music_tap_stop(void) { destroy_graph(); }

int music_tap_start(void) {
  destroy_graph();
  if (!macos_14_2_or_newer()) {
    return -1;
  }
  if (!load_tap_syms()) {
    return -1;
  }
  Class early_cls = tap_description_class();
  if (!early_cls ||
      ![early_cls instancesRespondToSelector:sel_registerName("initStereoGlobalTapButExcludeProcesses:")]) {
    return -1;
  }

  @autoreleasepool {
    atomic_store_explicit(&g_route_changed, 0, memory_order_relaxed);
    g_watching_route = AudioObjectAddPropertyListener(kAudioObjectSystemObject, &kDefaultOutput,
                                                       output_changed, NULL) == noErr;
    g_output = default_output();
    NSString *output_uid = output_uid_for_device(g_output);
    if (output_uid.length == 0) return -9;

    AudioObjectID self_obj = process_object_for_pid(getpid());
    NSArray *exclude = self_obj != kAudioObjectUnknown ? @[ @(self_obj) ] : @[];

    Class cls = tap_description_class();
    SEL init_sel = sel_registerName("initStereoGlobalTapButExcludeProcesses:");
    id allocated = ((id(*)(id, SEL))objc_msgSend)((id)cls, sel_registerName("alloc"));
    id tap = ((id(*)(id, SEL, id))objc_msgSend)(allocated, init_sel, exclude);
    if (!tap) {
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
      return -3;
    }

    AudioObjectID tap_id = kAudioObjectUnknown;
    OSStatus st = g_create_tap(tap, &tap_id);
    if (st != noErr || tap_id == kAudioObjectUnknown) return -4;
    g_tap = tap_id;
    g_tap_obj = (__bridge_retained void *)tap;

    NSString *agg_uid = [[NSUUID UUID] UUIDString];
    // Auto-start must be NO. YES returns noErr and then never calls the IO proc
    // unless some other client is already running the device.
    NSDictionary *props = @{
      @kAudioAggregateDeviceNameKey : @"KuroCat Music Tap",
      @kAudioAggregateDeviceUIDKey : agg_uid,
      @kAudioAggregateDeviceMainSubDeviceKey : output_uid,
      @kAudioAggregateDeviceClockDeviceKey : output_uid,
      @kAudioAggregateDeviceIsPrivateKey : @YES,
      @kAudioAggregateDeviceIsStackedKey : @NO,
      @kAudioAggregateDeviceTapAutoStartKey : @NO,
      @kAudioAggregateDeviceSubDeviceListKey : @[ @{@kAudioSubDeviceUIDKey : output_uid} ],
      @kAudioAggregateDeviceTapListKey : @[ @{@kAudioSubTapUIDKey : tap_uid, @kAudioSubTapDriftCompensationKey : @YES} ],
    };

    AudioObjectID aggregate = kAudioObjectUnknown;
    st = AudioHardwareCreateAggregateDevice((__bridge CFDictionaryRef)props, &aggregate);
    if (st != noErr || aggregate == kAudioObjectUnknown) {
      destroy_graph();
      return -5;
    }
    g_aggregate = aggregate;

    AudioStreamBasicDescription tap_fmt;
    AudioStreamBasicDescription agg_fmt;
    int have_tap_fmt = read_asbd(tap_id, kAudioTapPropertyFormat, kAudioObjectPropertyScopeGlobal, &tap_fmt);
    int have_agg_fmt =
        read_asbd(aggregate, kAudioDevicePropertyStreamFormat, kAudioObjectPropertyScopeInput, &agg_fmt);

    const AudioStreamBasicDescription *layout = have_agg_fmt && agg_fmt.mChannelsPerFrame > 0 ? &agg_fmt : &tap_fmt;
    if ((!have_tap_fmt && !have_agg_fmt) || layout->mChannelsPerFrame < 1) {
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
    if (st != noErr || !g_proc) {
      destroy_graph();
      return -7;
    }
    st = AudioDeviceStart(aggregate, g_proc);
    if (st != noErr) {
      destroy_graph();
      return -8;
    }

    return 0;
  }
}
