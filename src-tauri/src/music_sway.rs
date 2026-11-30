//! Bear music sway. macOS 14.2+ listens to system output through a process tap
//! and emits a few levels. Other platforms report the feature as unavailable.
//! No waveform is stored. Diagnostics go to ~/Library/Logs/kuro-cat-pet/kurocat.log.

use serde::Serialize;
use tauri::{AppHandle, Emitter};

#[cfg_attr(not(target_os = "macos"), allow(dead_code))]
const SILENCE_RMS: f32 = 0.0045;
#[cfg_attr(not(target_os = "macos"), allow(dead_code))]
const SILENCE_FOR_MS: u32 = 1500;
#[cfg_attr(not(target_os = "macos"), allow(dead_code))]
const MIN_BEAT_GAP_MS: u32 = 280;

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct MusicSwayState {
    pub supported: bool,
    pub running: bool,
    pub hint: String,
}

#[cfg_attr(not(target_os = "macos"), allow(dead_code))]
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct MusicFrame {
    pub loudness: f32,
    pub bass: f32,
    pub beat: bool,
    pub active: bool,
    pub cheap: bool,
}

#[cfg(target_os = "macos")]
#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct MusicSwayEvent {
    loudness: f32,
    bass: f32,
    beat: bool,
    active: bool,
}

/// 20 ms windows in, a beat/loudness decision out. Pure so Linux tests can run it.
#[cfg_attr(not(target_os = "macos"), allow(dead_code))]
#[derive(Debug)]
pub struct MusicAnalyzer {
    prev_bass: f32,
    clock_ms: u32,
    last_beat_ms: u32,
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
            last_beat_ms: 0,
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
    pub fn push(&mut self, rms: f32, bass: f32, sound_latch: bool, dt_ms: u32) -> Option<MusicFrame> {
        let dt_ms = dt_ms.max(1);
        self.clock_ms = self.clock_ms.saturating_add(dt_ms);
        if self.cheap {
            if sound_latch || rms > SILENCE_RMS || bass > SILENCE_RMS {
                self.cheap = false;
                self.silence_ms = 0;
                self.told_idle = false;
                self.prev_bass = bass;
            } else {
                return None;
            }
        }

        let flux = (bass - self.prev_bass).max(0.0);
        self.prev_bass = bass;
        let since_beat = self.clock_ms.saturating_sub(self.last_beat_ms);
        let beat = flux > 0.012 && bass > 0.02 && rms > 0.008 && since_beat > MIN_BEAT_GAP_MS;
        if beat {
            self.last_beat_ms = self.clock_ms;
        }

        let silent = rms < SILENCE_RMS && bass < SILENCE_RMS;
        if silent {
            self.silence_ms = self.silence_ms.saturating_add(dt_ms);
            if self.silence_ms >= SILENCE_FOR_MS {
                self.cheap = true;
                if !self.told_idle {
                    self.told_idle = true;
                    return Some(MusicFrame {
                        loudness: 0.0,
                        bass: 0.0,
                        beat: false,
                        active: false,
                        cheap: true,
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
pub(crate) fn format_unix_utc(secs: u64) -> String {
    let days = secs / 86_400;
    let tod = secs % 86_400;
    let hour = tod / 3_600;
    let minute = (tod % 3_600) / 60;
    let second = tod % 60;
    let z = days as i64 + 719_468;
    let era = if z >= 0 { z / 146_097 } else { (z - 146_096) / 146_097 };
    let doe = (z - era * 146_097) as u64;
    let yoe = (doe - doe / 1_460 + doe / 36_524 - doe / 146_096) / 365;
    let y = yoe as i64 + era * 400;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let day = doy - (153 * mp + 2) / 5 + 1;
    let month = if mp < 10 { mp + 3 } else { mp - 9 };
    let year = if month <= 2 { y + 1 } else { y };
    format!("{year:04}-{month:02}-{day:02}T{hour:02}:{minute:02}:{second:02}Z")
}

pub(crate) fn fresh_window(fresh: bool, rms: f32, bass: f32, wake: bool) -> Option<(f32, f32, bool)> {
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

#[cfg(target_os = "macos")]
fn emit_frame(app: &AppHandle, frame: MusicFrame) {
    let _ = app.emit(
        "music-sway",
        MusicSwayEvent {
            loudness: (frame.loudness * 1000.0).round() / 1000.0,
            bass: (frame.bass * 1000.0).round() / 1000.0,
            beat: frame.beat,
            active: frame.active,
        },
    );
}

pub fn capability() -> MusicSwayState {
    #[cfg(target_os = "macos")]
    {
        let supported = mac::tap_supported();
        mac::log_gate_once(supported);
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
    #[cfg(not(target_os = "macos"))]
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
    #[cfg(not(target_os = "macos"))]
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
        peak: f32,
        seq: u32,
    }

    unsafe extern "C" {
        fn music_tap_available() -> i32;
        fn music_tap_start() -> i32;
        fn music_tap_stop();
        fn music_tap_set_cheap(cheap: i32);
        fn music_tap_take_sound() -> i32;
        fn music_tap_read(out: *mut MusicTapMeters);
        fn music_tap_last_status() -> i32;
        fn music_tap_copy_detail(buf: *mut u8, cap: i32);
        fn music_tap_copy_os(buf: *mut u8, cap: i32);
        fn music_tap_callbacks() -> u32;
        fn music_tap_device_running() -> i32;
        fn music_tap_rate() -> f32;
        fn music_tap_seen_buffers() -> i32;
        fn music_tap_seen_ch0() -> i32;
        fn music_tap_seen_ch_last() -> i32;
        fn music_tap_seen_bytes0() -> i32;
    }

    fn log_path() -> std::path::PathBuf {
        let home = std::env::var("HOME").unwrap_or_else(|_| "/tmp".to_string());
        std::path::PathBuf::from(home)
            .join("Library")
            .join("Logs")
            .join("kuro-cat-pet")
            .join("kurocat.log")
    }

    fn utc_stamp() -> String {
        let secs = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .map(|d| d.as_secs())
            .unwrap_or(0);
        format_unix_utc(secs)
    }

    fn prepare_log_file() {
        let path = log_path();
        if let Some(parent) = path.parent() {
            let _ = std::fs::create_dir_all(parent);
        }
        if let Ok(meta) = std::fs::metadata(&path) {
            if meta.len() > 256 * 1024 {
                let _ = std::fs::rename(&path, path.with_extension("log.1"));
            }
        }
    }

    fn log_line(line: &str) {
        use std::io::Write;
        prepare_log_file();
        let path = log_path();
        if let Ok(mut file) = std::fs::OpenOptions::new().create(true).append(true).open(&path) {
            let _ = writeln!(file, "{} {line}", utc_stamp());
        }
    }

    fn log_detail() {
        let mut buf = [0u8; 1600];
        unsafe { music_tap_copy_detail(buf.as_mut_ptr(), buf.len() as i32) };
        let len = buf.iter().position(|b| *b == 0).unwrap_or(buf.len());
        let text = String::from_utf8_lossy(&buf[..len]);
        let trimmed = text.trim();
        if trimmed.is_empty() {
            log_line("music-sway (no tap detail)");
            return;
        }
        for line in trimmed.lines() {
            log_line(&format!("music-sway {line}"));
        }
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

    pub fn log_gate_once(supported: bool) {
        static ONCE: std::sync::Once = std::sync::Once::new();
        ONCE.call_once(|| {
            let mut buf = [0u8; 64];
            unsafe { music_tap_copy_os(buf.as_mut_ptr(), buf.len() as i32) };
            let len = buf.iter().position(|b| *b == 0).unwrap_or(buf.len());
            let os = String::from_utf8_lossy(&buf[..len]);
            log_line(&format!(
                "music-sway availability os={os} supported={} (numeric >= 14.2 only) log={}",
                u8::from(supported),
                log_path().display()
            ));
        });
    }

    pub fn is_running() -> bool {
        session()
            .lock()
            .map(|s| s.join.is_some())
            .unwrap_or(false)
    }

    fn stop_locked(session: &mut Session) {
        session.stop.store(true, Ordering::Relaxed);
        if let Some(join) = session.join.take() {
            let _ = join.join();
        }
        unsafe { music_tap_stop() };
    }

    pub fn set_enabled(app: AppHandle, enabled: bool) {
        prepare_log_file();
        log_line(&format!(
            "music-sway set_enabled={enabled} supported={} log={}",
            tap_supported() as u8,
            log_path().display()
        ));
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
        log_detail();
        if code != 0 {
            let status = unsafe { music_tap_last_status() };
            log_line(&format!("music-sway start failed code={code} osstatus={status}"));
            unsafe { music_tap_stop() };
            // Stay enabled. The 14.2 hint is only for an older OS, and the
            // reason for this failure is in the log, not a greyed toggle.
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
        log_line("music-sway start ok");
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
        let mut last_emit = MusicFrame {
            loudness: -1.0,
            bass: -1.0,
            beat: false,
            active: false,
            cheap: false,
        };
        let mut last_emit_at = Instant::now() - Duration::from_secs(1);
        let mut last_log_at = Instant::now();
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
                peak: 0.0,
                seq: 0,
            };
            unsafe { music_tap_read(&mut meters) };
            if last_log_at.elapsed() >= Duration::from_secs(2) {
                last_log_at = Instant::now();
                log_line(&format!(
                    "music-sway tick callbacks={} running={} rate={:.0} buffers={} ch0={} chLast={} bytes0={} seq={} rms={:.5} bass={:.5} peak={:.5} cheap={}",
                    unsafe { music_tap_callbacks() },
                    unsafe { music_tap_device_running() },
                    unsafe { music_tap_rate() },
                    unsafe { music_tap_seen_buffers() },
                    unsafe { music_tap_seen_ch0() },
                    unsafe { music_tap_seen_ch_last() },
                    unsafe { music_tap_seen_bytes0() },
                    meters.seq,
                    meters.rms,
                    meters.bass,
                    meters.peak,
                    u8::from(cheap),
                ));
            }
            let wake = unsafe { music_tap_take_sound() } == 1 || meters.peak > 0.003;
            let fresh = meters.seq != 0 && meters.seq != last_seq;
            if fresh {
                last_seq = meters.seq;
            }
            let Some((rms, bass, wake)) = fresh_window(fresh, meters.rms, meters.bass, wake) else {
                continue;
            };
            let dt = if cheap { CHEAP_POLL_MS } else { ANALYSIS_MS };
            if let Some(frame) = analyzer.push(rms, bass, wake, dt) {
                let changed = frame.beat
                    || frame.active != last_emit.active
                    || frame.cheap != last_emit.cheap
                    || (frame.loudness - last_emit.loudness).abs() > 0.01
                    || (frame.bass - last_emit.bass).abs() > 0.01;
                let heartbeat = last_emit_at.elapsed() >= Duration::from_millis(500);
                if changed || heartbeat {
                    emit_frame(&app, frame);
                    last_emit = frame;
                    last_emit_at = Instant::now();
                }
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
        assert!(resumed.is_some(), "a sound latch should leave the cheap path");
        assert!(!analyzer.cheap());
    }

    #[test]
    fn utc_stamp_matches_known_instants() {
        assert_eq!(format_unix_utc(0), "1970-01-01T00:00:00Z");
        assert_eq!(format_unix_utc(1_700_000_000), "2023-11-14T22:13:20Z");
    }

    #[test]
    fn a_stale_meter_is_not_silence() {
        assert!(fresh_window(false, 0.0, 0.0, false).is_none());
        let woke = fresh_window(false, 0.0, 0.0, true).expect("a wake latch is sound");
        assert!(woke.0 >= 0.01);
        let quiet = fresh_window(true, 0.001, 0.001, false).expect("a fresh quiet window still counts");
        assert!(quiet.0 < 0.003);
    }

    #[test]
    fn quiet_windows_are_not_beats() {
        let mut analyzer = MusicAnalyzer::new();
        for _ in 0..30 {
            if let Some(frame) = analyzer.push(0.02, 0.01, false, 20) {
                assert!(!frame.beat);
            }
        }
    }
}
