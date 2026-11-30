// System-output tap for macOS 14.2+.
// The process tap and aggregate device are created only while the toggle is on.
// The IO callback publishes RMS, low-frequency energy, and a peak. It never
// writes samples anywhere. The version gate is NSProcessInfo, not @available:
// @available emits ___isPlatformVersionAtLeast, which rustc does not link from
// compiler-rt. New symbols are looked up at runtime (dlsym / NSClassFromString)
// so this file also does not hard-link AudioHardwareCreateProcessTap. Below
// 14.2 the file stays inert and the app still launches.

#import <AudioToolbox/AudioToolbox.h>
#import <CoreAudio/CoreAudio.h>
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
  float peak;
  uint32_t seq;
} MusicTapMeters;

typedef OSStatus (*CreateTapFn)(id description, AudioObjectID *out_tap);
typedef OSStatus (*DestroyTapFn)(AudioObjectID tap);

static CreateTapFn g_create_tap = NULL;
static DestroyTapFn g_destroy_tap = NULL;
static AudioDeviceIOProcID g_proc = NULL;
static AudioObjectID g_aggregate = 0;
static AudioObjectID g_tap = 0;
static void *g_tap_obj = NULL;
static OSStatus g_last_status = 0;
static int g_running = 0;

static _Atomic float g_rms = 0;
static _Atomic float g_bass = 0;
static _Atomic float g_peak = 0;
static _Atomic uint32_t g_seq = 0;
static _Atomic int g_sound = 0;
static _Atomic int g_cheap = 0;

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
static int g_non_interleaved = 0;

static BOOL macos_14_2_or_newer(void) {
  NSOperatingSystemVersion need = {14, 2, 0};
  return [[NSProcessInfo processInfo] isOperatingSystemAtLeastVersion:need];
}

static Class tap_description_class(void) {
  return NSClassFromString(@"CATapDescription");
}

static BOOL load_tap_syms(void) {
  if (g_create_tap && g_destroy_tap) return YES;
  // dlsym, not a direct call: a direct reference would require the 14.2
  // symbol at link time and can pull __isPlatformVersionAtLeast back in.
  g_create_tap = (CreateTapFn)dlsym(RTLD_DEFAULT, "AudioHardwareCreateProcessTap");
  g_destroy_tap = (DestroyTapFn)dlsym(RTLD_DEFAULT, "AudioHardwareDestroyProcessTap");
  return g_create_tap != NULL && g_destroy_tap != NULL;
}

static NSString *cf_key(const char *symbol, NSString *fallback) {
  CFStringRef *slot = (CFStringRef *)dlsym(RTLD_DEFAULT, symbol);
  if (slot && *slot) return (__bridge NSString *)(*slot);
  return fallback;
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

static void consume_buffer(const AudioBuffer *buffer) {
  if (!buffer->mData || buffer->mDataByteSize == 0 || g_channels <= 0) return;
  int stride = g_non_interleaved ? 1 : g_channels;
  int frames = (int)(buffer->mDataByteSize / (UInt32)(g_bytes_per_sample * (g_non_interleaved ? 1 : g_channels)));
  if (frames <= 0) return;
  const int cheap = atomic_load_explicit(&g_cheap, memory_order_relaxed);
  const float gate = 0.02f;
  for (int i = 0; i < frames; i++) {
    float mono = 0;
    int chs = g_non_interleaved ? 1 : g_channels;
    for (int c = 0; c < chs; c++) {
      mono += sample_as_float(buffer->mData, i * stride + c);
    }
    mono /= (float)chs;
    float abs_s = fabsf(mono);
    if (cheap) {
      if (abs_s > gate) {
        atomic_store_explicit(&g_sound, 1, memory_order_relaxed);
        atomic_store_explicit(&g_peak, abs_s, memory_order_relaxed);
        return;
      }
      continue;
    }
    if (abs_s > g_acc_peak) g_acc_peak = abs_s;
    g_lp += g_lp_alpha * (mono - g_lp);
    g_acc_sq += mono * mono;
    g_acc_bass_sq += g_lp * g_lp;
    g_acc_n += 1;
    if (g_acc_n >= g_window) publish_window();
  }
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
  if (!input) return noErr;
  if (g_non_interleaved && input->mNumberBuffers > 1) {
    // Average the first two channels without allocating.
    const AudioBuffer *a = &input->mBuffers[0];
    const AudioBuffer *b = &input->mBuffers[1];
    int frames = (int)(a->mDataByteSize / (UInt32)g_bytes_per_sample);
    int frames_b = (int)(b->mDataByteSize / (UInt32)g_bytes_per_sample);
    if (frames_b < frames) frames = frames_b;
    const int cheap = atomic_load_explicit(&g_cheap, memory_order_relaxed);
    for (int i = 0; i < frames; i++) {
      float mono = 0.5f * (sample_as_float(a->mData, i) + sample_as_float(b->mData, i));
      float abs_s = fabsf(mono);
      if (cheap) {
        if (abs_s > 0.02f) {
          atomic_store_explicit(&g_sound, 1, memory_order_relaxed);
          atomic_store_explicit(&g_peak, abs_s, memory_order_relaxed);
          return noErr;
        }
        continue;
      }
      if (abs_s > g_acc_peak) g_acc_peak = abs_s;
      g_lp += g_lp_alpha * (mono - g_lp);
      g_acc_sq += mono * mono;
      g_acc_bass_sq += g_lp * g_lp;
      g_acc_n += 1;
      if (g_acc_n >= g_window) publish_window();
    }
    return noErr;
  }
  for (UInt32 i = 0; i < input->mNumberBuffers; i++) {
    consume_buffer(&input->mBuffers[i]);
  }
  return noErr;
}

static void reset_meters(void) {
  g_lp = 0;
  g_acc_sq = 0;
  g_acc_bass_sq = 0;
  g_acc_peak = 0;
  g_acc_n = 0;
  atomic_store_explicit(&g_rms, 0, memory_order_relaxed);
  atomic_store_explicit(&g_bass, 0, memory_order_relaxed);
  atomic_store_explicit(&g_peak, 0, memory_order_relaxed);
  atomic_store_explicit(&g_sound, 0, memory_order_relaxed);
  atomic_store_explicit(&g_cheap, 0, memory_order_relaxed);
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
  reset_meters();
}

int music_tap_available(void) {
  if (!macos_14_2_or_newer()) return 0;
  Class cls = tap_description_class();
  if (!cls) return 0;
  if (![cls instancesRespondToSelector:sel_registerName("initStereoGlobalTapButExcludeProcesses:")]) {
    return 0;
  }
  return load_tap_syms() ? 1 : 0;
}

int music_tap_last_status(void) { return (int)g_last_status; }

void music_tap_set_cheap(int cheap) {
  atomic_store_explicit(&g_cheap, cheap ? 1 : 0, memory_order_relaxed);
  if (!cheap) atomic_store_explicit(&g_sound, 0, memory_order_relaxed);
}

int music_tap_take_sound(void) {
  return atomic_exchange_explicit(&g_sound, 0, memory_order_relaxed);
}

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
  g_last_status = 0;
  destroy_graph();
  if (!music_tap_available()) return -1;

  @autoreleasepool {
    Class cls = tap_description_class();
    SEL init_sel = sel_registerName("initStereoGlobalTapButExcludeProcesses:");
    id allocated = ((id(*)(id, SEL))objc_msgSend)((id)cls, sel_registerName("alloc"));
    NSArray *exclude = @[ @(getpid()) ];
    id tap = ((id(*)(id, SEL, id))objc_msgSend)(allocated, init_sel, exclude);
    if (!tap) {
      g_last_status = -2;
      return -2;
    }
    if ([tap respondsToSelector:sel_registerName("setName:")]) {
      ((void (*)(id, SEL, id))objc_msgSend)(tap, sel_registerName("setName:"), @"KuroCat Music");
    }
    // CATapUnmuted: keep the user's music playing through the speakers.
    if ([tap respondsToSelector:sel_registerName("setMuteBehavior:")]) {
      ((void (*)(id, SEL, NSInteger))objc_msgSend)(tap, sel_registerName("setMuteBehavior:"), 0);
    }
    if ([tap respondsToSelector:sel_registerName("setPrivate:")]) {
      ((void (*)(id, SEL, BOOL))objc_msgSend)(tap, sel_registerName("setPrivate:"), YES);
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
      return -3;
    }

    AudioObjectID tap_id = kAudioObjectUnknown;
    OSStatus st = g_create_tap(tap, &tap_id);
    g_last_status = st;
    if (st != noErr || tap_id == kAudioObjectUnknown) return -4;
    g_tap = tap_id;
    g_tap_obj = (__bridge_retained void *)tap;

    NSString *agg_uid = [[NSUUID UUID] UUIDString];
    NSString *sub_uid_key = cf_key("kAudioSubTapUIDKey", @"uid");
    NSString *sub_drift_key = cf_key("kAudioSubTapDriftCompensationKey", @"driftcompensation");
    NSString *name_key = cf_key("kAudioAggregateDeviceNameKey", @"name");
    NSString *uid_key = cf_key("kAudioAggregateDeviceUIDKey", @"uid");
    NSString *master_key = cf_key("kAudioAggregateDeviceMainSubDeviceKey", @"master");
    NSString *private_key = cf_key("kAudioAggregateDeviceIsPrivateKey", @"private");
    NSString *stacked_key = cf_key("kAudioAggregateDeviceIsStackedKey", @"stacked");
    NSString *auto_key = cf_key("kAudioAggregateDeviceTapAutoStartKey", @"tapautostart");
    NSString *list_key = cf_key("kAudioAggregateDeviceSubDeviceListKey", @"subdevices");

    NSDictionary *props = @{
      name_key : @"KuroCat Music Tap",
      uid_key : agg_uid,
      master_key : tap_uid,
      private_key : @YES,
      stacked_key : @NO,
      auto_key : @YES,
      list_key : @[ @{sub_uid_key : tap_uid, sub_drift_key : @YES} ],
    };

    AudioObjectID aggregate = kAudioObjectUnknown;
    st = AudioHardwareCreateAggregateDevice((__bridge CFDictionaryRef)props, &aggregate);
    g_last_status = st;
    if (st != noErr || aggregate == kAudioObjectUnknown) {
      destroy_graph();
      return -5;
    }
    g_aggregate = aggregate;

    AudioObjectPropertyAddress addr = {kAudioDevicePropertyStreamFormat, kAudioObjectPropertyScopeInput, 0};
    AudioStreamBasicDescription fmt;
    memset(&fmt, 0, sizeof(fmt));
    UInt32 size = sizeof(fmt);
    st = AudioObjectGetPropertyData(aggregate, &addr, 0, NULL, &size, &fmt);
    if (st != noErr || fmt.mSampleRate < 8000 || fmt.mChannelsPerFrame < 1) {
      g_last_status = st != noErr ? st : -6;
      destroy_graph();
      return -6;
    }
    g_channels = (int)fmt.mChannelsPerFrame;
    g_is_float = (fmt.mFormatFlags & kAudioFormatFlagIsFloat) != 0;
    g_bytes_per_sample = (int)(fmt.mBitsPerChannel / 8);
    if (g_bytes_per_sample < 2) g_bytes_per_sample = 4;
    g_non_interleaved = (fmt.mFormatFlags & kAudioFormatFlagIsNonInterleaved) != 0;
    double rate = fmt.mSampleRate > 0 ? fmt.mSampleRate : 48000.0;
    g_window = (int)(rate * 0.020);
    if (g_window < 64) g_window = 64;
    float fc = 120.0f;
    g_lp_alpha = 1.0f - expf(-2.0f * (float)M_PI * fc / (float)rate);
    reset_meters();

    st = AudioDeviceCreateIOProcID(aggregate, music_io, NULL, &g_proc);
    g_last_status = st;
    if (st != noErr || !g_proc) {
      destroy_graph();
      return -7;
    }
    st = AudioDeviceStart(aggregate, g_proc);
    g_last_status = st;
    if (st != noErr) {
      destroy_graph();
      return -8;
    }
    g_running = 1;
    return 0;
  }
}
