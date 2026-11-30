//! Bear music sway. macOS 14.2+ listens to system output through a process tap
//! and Windows listens to the default playback endpoint through WASAPI loopback.
//! No waveform is stored.

use serde::Serialize;
use tauri::{AppHandle, Emitter};

#[cfg_attr(not(target_os = "macos"), allow(dead_code))]
const SILENCE_RMS: f32 = 0.0045;
#[cfg_attr(not(target_os = "macos"), allow(dead_code))]
const SILENCE_FOR_MS: u32 = 1500;
#[cfg_attr(not(target_os = "macos"), allow(dead_code))]
const MIN_BEAT_GAP_MS: u64 = 145;

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct MusicSwayState {
    pub supported: bool,
    pub running: bool,
    pub hint: String,
}

#[derive(Clone, Copy, Debug, Default, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct MusicFrame {
    pub loudness: f32,
    pub bass: f32,
    pub beat: bool,
    pub strength: f32,
    pub accent_only: bool,
    pub period_ms: f32,
    pub confidence: f32,
    pub active: bool,
    #[serde(skip)]
    pub cheap: bool,
}

/// Lock after three consistent intervals. Off-grid accents still reach the
/// animation, but do not shift the clock. Allow one missing beat.
#[derive(Default, Debug)]
struct BeatClock {
    onsets: std::collections::VecDeque<u64>,
    period: f32,
    anchor: u64,
}

impl BeatClock {
    fn observe(&mut self, now: u64, onset: bool) {
        let elapsed = (now - self.anchor) as f32;
        if self.period > 0.0 && elapsed > self.period * 2.15 {
            self.period = 0.0;
        }
        if !onset {
            return;
        }
        if self.onsets.len() == 8 {
            self.onsets.pop_front();
        }
        self.onsets.push_back(now);
        if self.period > 0.0 {
            let steps = (elapsed / self.period).round();
            if steps >= 1.0 && (elapsed - steps * self.period).abs() <= self.period * 0.15 {
                self.period += 0.2 * (elapsed / steps - self.period);
                self.anchor = now;
                return;
            }
        }
        let n = self.onsets.len();
        if n < 4 {
            return;
        }
        let mean = (now - self.onsets[n - 4]) as f32 / 3.0;
        // Allow a 20 ms window to straddle the BPM boundaries.
        if (325.0..=1010.0).contains(&mean)
            && (n - 3..n).all(|i| {
                let gap = (self.onsets[i] - self.onsets[i - 1]) as f32;
                (gap - mean).abs() <= mean * 0.15
            })
        {
            self.period = mean.clamp(60000.0 / 180.0, 1000.0);
            self.anchor = now;
        }
    }
}

/// 20 ms windows in, a beat/loudness decision out. Pure so Linux tests can run it.
#[cfg_attr(not(target_os = "macos"), allow(dead_code))]
#[derive(Debug)]
pub struct MusicAnalyzer {
    prev_bass: f32,
    clock_ms: u64,
    prev_rms: f32,
    flux_mean: f32,
    level_mean: f32,
    onset_level: f32,
    tempo: BeatClock,
    last_beat_ms: Option<u64>,
    silence_ms: u32,
    cheap: bool,
    told_idle: bool,
}

#[cfg_attr(not(target_os = "macos"), allow(dead_code))]
impl MusicAnalyzer {
    pub fn new() -> Self {
        Self {
            prev_bass: 0.0,
            clock_ms: 0,
            last_beat_ms: None,
            prev_rms: 0.0,
            flux_mean: 0.0,
            level_mean: 0.0,
            onset_level: 0.015,
            tempo: BeatClock::default(),
            silence_ms: 0,
            cheap: false,
            told_idle: false,
        }
    }

    pub fn cheap(&self) -> bool {
        self.cheap
    }

    /// `sound_latch` is set by the cheap IO scan when energy returns.
    /// `None` means "stay quiet, don't emit".
    pub fn push(
        &mut self,
        rms: f32,
        bass: f32,
        sound_latch: bool,
        dt_ms: u32,
    ) -> Option<MusicFrame> {
        let dt_ms = dt_ms.max(1);
        self.clock_ms = self.clock_ms.saturating_add(dt_ms.into());
        if self.cheap {
            if sound_latch || rms > SILENCE_RMS || bass > SILENCE_RMS {
                self.cheap = false;
                self.silence_ms = 0;
                self.told_idle = false;
            } else {
                return None;
            }
        }

        let flux = 0.65 * (bass - self.prev_bass).max(0.0) + 0.35 * (rms - self.prev_rms).max(0.0);
        self.prev_bass = bass;
        self.prev_rms = rms;
        let threshold = (self.flux_mean * 2.8 + self.level_mean * 0.08).max(0.0018);
        let beat = flux > threshold
            && rms.max(bass) >= SILENCE_RMS
            && self
                .last_beat_ms
                .is_none_or(|last| self.clock_ms - last >= MIN_BEAT_GAP_MS);
        let strength = (flux / (self.onset_level.max(0.006) * 2.0)).clamp(0.0, 1.0);
        let follow = dt_ms as f32 / (1000.0 + dt_ms as f32);
        self.flux_mean += follow * (flux - self.flux_mean);
        self.level_mean += follow * (rms.max(bass) - self.level_mean);
        if beat {
            self.last_beat_ms = Some(self.clock_ms);
            self.onset_level += 0.3 * (flux - self.onset_level);
        }
        self.tempo.observe(self.clock_ms, beat);

        let silent = rms < SILENCE_RMS && bass < SILENCE_RMS;
        if silent {
            self.silence_ms = self.silence_ms.saturating_add(dt_ms);
            if self.silence_ms >= SILENCE_FOR_MS {
                self.cheap = true;
                self.onset_level = 0.015;
                self.tempo = BeatClock::default();
                self.last_beat_ms = None;
                if !self.told_idle {
                    self.told_idle = true;
                    return Some(MusicFrame {
                        loudness: 0.0,
                        bass: 0.0,
                        beat: false,
                        active: false,
                        cheap: true,
                        ..MusicFrame::default()
                    });
                }
                return None;
            }
        } else {
            self.silence_ms = 0;
            self.told_idle = false;
        }

        Some(MusicFrame {
            loudness: loudness_from_rms(rms),
            bass: loudness_from_rms(bass * 1.35),
            beat,
            accent_only: beat && self.tempo.period > 0.0 && self.tempo.anchor != self.clock_ms,
            strength: if beat { strength } else { 0.0 },
            period_ms: self.tempo.period,
            confidence: if self.tempo.period > 0.0 { 1.0 } else { 0.0 },
            active: true,
            cheap: false,
        })
    }
}

#[cfg_attr(not(target_os = "macos"), allow(dead_code))]
fn loudness_from_rms(rms: f32) -> f32 {
    if !rms.is_finite() || rms <= 0.0 {
        return 0.0;
    }
    (1.0 - (-rms * 22.0).exp()).clamp(0.0, 1.0)
}

/// A repeated meter is the same window, not a stretch of silence.
/// A wake latch with an empty meter still counts as sound so the cheap scan can resume.
pub(crate) fn fresh_window(
    fresh: bool,
    rms: f32,
    bass: f32,
    wake: bool,
) -> Option<(f32, f32, bool)> {
    if !fresh && !wake {
        return None;
    }
    let rms = if wake && rms < 0.003 { 0.01 } else { rms };
    let bass = if wake && bass < 0.003 { rms } else { bass };
    Some((rms, bass, wake))
}

fn emit_state(app: &AppHandle, state: &MusicSwayState) {
    let _ = app.emit("music-sway-state", state);
}

#[cfg(any(windows, target_os = "macos"))]
fn emit_frame(app: &AppHandle, frame: MusicFrame) {
    let _ = app.emit("music-sway", frame);
}

#[cfg(windows)]
mod windows_capture;

#[cfg(any(windows, target_os = "macos"))]
struct FramePublisher {
    previous: MusicFrame,
    sent: Option<std::time::Instant>,
}

#[cfg(any(windows, target_os = "macos"))]
impl FramePublisher {
    fn new() -> Self {
        Self {
            previous: MusicFrame::default(),
            sent: None,
        }
    }

    fn publish(&mut self, app: &AppHandle, frame: MusicFrame) {
        let elapsed = self
            .sent
            .map_or(std::time::Duration::MAX, |sent| sent.elapsed())
            .as_millis();
        // Between beats the renderer only needs a level heartbeat and immediate
        // transitions into or out of audible sound (including sustained notes).
        let audible = |f: &MusicFrame| f.loudness > 0.06 || f.bass > 0.06;
        let level_changed = audible(&frame) != audible(&self.previous);
        if frame.beat
            || frame.active != self.previous.active
            || elapsed >= 500
            || (level_changed && elapsed >= 100)
        {
            emit_frame(app, frame);
            self.previous = frame;
            self.sent = Some(std::time::Instant::now());
        }
    }
}

pub fn capability() -> MusicSwayState {
    #[cfg(target_os = "macos")]
    {
        let supported = mac::tap_supported();
        MusicSwayState {
            supported,
            running: mac::is_running(),
            hint: if supported {
                String::new()
            } else {
                "unavailable".into()
            },
        }
    }
    #[cfg(windows)]
    {
        windows_capture::state()
    }
    #[cfg(not(any(windows, target_os = "macos")))]
    {
        MusicSwayState {
            supported: false,
            running: false,
            hint: "unavailable".into(),
        }
    }
}

pub fn set_enabled(app: &AppHandle, enabled: bool) {
    #[cfg(target_os = "macos")]
    mac::set_enabled(app.clone(), enabled);
    #[cfg(windows)]
    windows_capture::set_enabled(app, enabled);
    #[cfg(not(any(windows, target_os = "macos")))]
    {
        let _ = enabled;
        emit_state(
            app,
            &MusicSwayState {
                supported: false,
                running: false,
                hint: "unavailable".into(),
            },
        );
    }
}

#[cfg(target_os = "macos")]
mod mac {
    use super::*;
    use std::sync::atomic::{AtomicBool, Ordering};
    use std::sync::{Arc, Mutex};
    use std::thread::{self, JoinHandle};
    use std::time::{Duration, Instant};

    const ANALYSIS_MS: u32 = 20;
    const CHEAP_POLL_MS: u32 = 200;

    #[repr(C)]
    struct MusicTapMeters {
        rms: f32,
        bass: f32,
        seq: u32,
    }

    unsafe extern "C" {
        fn music_tap_available() -> i32;
        fn music_tap_start() -> i32;
        fn music_tap_stop();
        fn music_tap_set_cheap(cheap: i32);
        fn music_tap_take_sound() -> i32;
        fn music_tap_read(out: *mut MusicTapMeters);
    }

    struct Session {
        stop: Arc<AtomicBool>,
        join: Option<JoinHandle<()>>,
    }

    fn session() -> &'static Mutex<Session> {
        static SESSION: std::sync::OnceLock<Mutex<Session>> = std::sync::OnceLock::new();
        SESSION.get_or_init(|| {
            Mutex::new(Session {
                stop: Arc::new(AtomicBool::new(true)),
                join: None,
            })
        })
    }

    pub fn tap_supported() -> bool {
        unsafe { music_tap_available() == 1 }
    }

    pub fn is_running() -> bool {
        session().lock().map(|s| s.join.is_some()).unwrap_or(false)
    }

    fn stop_locked(session: &mut Session) {
        session.stop.store(true, Ordering::Relaxed);
        if let Some(join) = session.join.take() {
            let _ = join.join();
        }
        unsafe { music_tap_stop() };
    }

    pub fn set_enabled(app: AppHandle, enabled: bool) {
        let mut session = match session().lock() {
            Ok(guard) => guard,
            Err(poisoned) => poisoned.into_inner(),
        };
        stop_locked(&mut session);
        if !enabled {
            emit_state(
                &app,
                &MusicSwayState {
                    supported: tap_supported(),
                    running: false,
                    hint: String::new(),
                },
            );
            return;
        }
        if !tap_supported() {
            emit_state(
                &app,
                &MusicSwayState {
                    supported: false,
                    running: false,
                    hint: "unavailable".into(),
                },
            );
            return;
        }
        let code = unsafe { music_tap_start() };
        if code != 0 {
            unsafe { music_tap_stop() };
            emit_state(
                &app,
                &MusicSwayState {
                    supported: true,
                    running: false,
                    hint: String::new(),
                },
            );
            return;
        }

        let stop = Arc::new(AtomicBool::new(false));
        session.stop = Arc::clone(&stop);
        let app_thread = app.clone();
        session.join = Some(thread::spawn(move || analyze_loop(app_thread, stop)));
        emit_state(
            &app,
            &MusicSwayState {
                supported: true,
                running: true,
                hint: String::new(),
            },
        );
    }

    fn analyze_loop(app: AppHandle, stop: Arc<AtomicBool>) {
        let mut analyzer = MusicAnalyzer::new();
        let mut last_seq = 0u32;
        let mut cheap_applied = false;
        let mut publisher = FramePublisher::new();
        let mut last_analysis = Instant::now();
        while !stop.load(Ordering::Relaxed) {
            let cheap = analyzer.cheap();
            if cheap != cheap_applied {
                unsafe { music_tap_set_cheap(if cheap { 1 } else { 0 }) };
                cheap_applied = cheap;
            }
            thread::sleep(Duration::from_millis(if cheap {
                CHEAP_POLL_MS.into()
            } else {
                ANALYSIS_MS.into()
            }));
            if stop.load(Ordering::Relaxed) {
                break;
            }
            let mut meters = MusicTapMeters {
                rms: 0.0,
                bass: 0.0,
                seq: 0,
            };
            unsafe { music_tap_read(&mut meters) };
            let wake = unsafe { music_tap_take_sound() } == 1;
            let fresh = meters.seq != 0 && meters.seq != last_seq;
            if fresh {
                last_seq = meters.seq;
            }
            let Some((rms, bass, wake)) = fresh_window(fresh, meters.rms, meters.bass, wake) else {
                continue;
            };
            let now = Instant::now();
            let dt = (now - last_analysis).as_millis().min(u32::MAX as u128) as u32;
            last_analysis = now;
            if let Some(frame) = analyzer.push(rms, bass, wake, dt) {
                publisher.publish(&app, frame);
            }
        }
        unsafe { music_tap_set_cheap(0) };
        emit_frame(
            &app,
            MusicFrame {
                loudness: 0.0,
                bass: 0.0,
                beat: false,
                active: false,
                cheap: true,
                ..MusicFrame::default()
            },
        );
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn beats_follow_bass_pulses_without_a_rhythm_gate() {
        let mut analyzer = MusicAnalyzer::new();
        let mut beats = 0;
        for i in 0..100 {
            let bass = if i % 25 == 0 { 0.09 } else { 0.012 };
            if let Some(frame) = analyzer.push(0.05, bass, false, 20) {
                if frame.beat {
                    beats += 1;
                }
            }
        }
        assert!(beats >= 3, "expected a nod on each pulse, got {beats}");
    }

    #[test]
    fn silence_drops_to_cheap_and_a_latch_resumes() {
        let mut analyzer = MusicAnalyzer::new();
        let mut saw_idle = false;
        for _ in 0..80 {
            if let Some(frame) = analyzer.push(0.001, 0.001, false, 20) {
                if !frame.active && frame.cheap {
                    saw_idle = true;
                }
            }
        }
        assert!(saw_idle, "silence should emit one idle frame");
        assert!(analyzer.cheap());
        let resumed = analyzer.push(0.0, 0.0, true, 200);
        assert!(
            resumed.is_some(),
            "a sound latch should leave the cheap path"
        );
        assert!(!analyzer.cheap());
    }

    #[test]
    fn a_stale_meter_is_not_silence() {
        assert!(fresh_window(false, 0.0, 0.0, false).is_none());
        let woke = fresh_window(false, 0.0, 0.0, true).expect("a wake latch is sound");
        assert!(woke.0 >= 0.01);
        let quiet =
            fresh_window(true, 0.001, 0.001, false).expect("a fresh quiet window still counts");
        assert!(quiet.0 < 0.003);
    }

    #[test]
    fn locks_to_quiet_and_accented_metronomes() {
        for bpm in [80, 120, 160] {
            let mut analyzer = MusicAnalyzer::new();
            let mut count = 0;
            let mut last_index = -1;
            for t in (0..12_000).step_by(20) {
                let index = t * bpm / 60_000;
                let pulse = index != last_index;
                last_index = index;
                let level = if pulse {
                    if index % 4 == 0 {
                        0.022
                    } else {
                        0.008
                    }
                } else {
                    0.001
                };
                let frame = analyzer.push(level, level, false, 20).unwrap();
                assert_eq!(frame.beat, pulse);
                if pulse {
                    count += 1;
                    if count >= 4 {
                        assert!(!frame.accent_only);
                        assert!((frame.period_ms - 60_000.0 / bpm as f32).abs() < 20.0);
                    }
                }
            }
        }
    }

    #[test]
    fn off_grid_accent_missing_beat_and_tempo_change() {
        let mut clock = BeatClock::default();
        for t in [20, 520, 1020, 1520, 1740] {
            clock.observe(t, true);
        }
        assert_eq!(clock.anchor, 1520);
        clock.observe(2520, true);
        assert_eq!(clock.anchor, 2520);
        for t in [2920, 3320, 3720, 4120] {
            clock.observe(t, true);
        }
        assert!((clock.period - 400.0).abs() < 10.0);
        clock.observe(5020, false);
        assert_eq!(clock.period, 0.0);
    }

    #[test]
    fn quiet_windows_are_not_beats() {
        let mut analyzer = MusicAnalyzer::new();
        analyzer.push(0.02, 0.01, false, 20); // initial onset
        for _ in 0..30 {
            if let Some(frame) = analyzer.push(0.02, 0.01, false, 20) {
                assert!(!frame.beat);
            }
        }
    }
}
