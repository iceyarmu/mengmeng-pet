//! WASAPI shared-mode loopback. All COM interfaces and packet buffers stay on the worker.
use super::{emit_frame, emit_state, FramePublisher, MusicAnalyzer, MusicFrame, MusicSwayState};
use std::sync::{
    atomic::{AtomicU8, Ordering},
    mpsc, Mutex,
};
use std::thread::{self, JoinHandle};
use std::time::{Duration, Instant};
use tauri::AppHandle;
use windows::core::{Error, Result};
use windows::Win32::{Media::Audio::*, System::Com::*};

struct Worker {
    stop: mpsc::Sender<()>,
    join: JoinHandle<()>,
}
static WORKER: Mutex<Option<Worker>> = Mutex::new(None);
const OFF: u8 = 0;
const RUNNING: u8 = 1;
const WAITING: u8 = 2;
static STATUS: AtomicU8 = AtomicU8::new(OFF);

pub(super) fn state() -> MusicSwayState {
    let status = STATUS.load(Ordering::Acquire);
    MusicSwayState {
        supported: true,
        running: status == RUNNING,
        hint: if status == WAITING {
            "playback-device".into()
        } else {
            String::new()
        },
    }
}

fn status(app: &AppHandle, value: u8) {
    if STATUS.swap(value, Ordering::AcqRel) != value {
        emit_state(app, &state());
    }
}

pub(super) fn set_enabled(app: &AppHandle, enabled: bool) {
    let mut worker = WORKER.lock().unwrap_or_else(|e| e.into_inner());
    if let Some(old) = worker.take() {
        drop(old.stop);
        let _ = old.join.join();
    }
    if enabled {
        let (stop, rx) = mpsc::channel();
        let handle = app.clone();
        let join = thread::spawn(move || run(&handle, rx));
        *worker = Some(Worker { stop, join });
    } else {
        status(app, OFF);
    }
}

fn stopped(rx: &mpsc::Receiver<()>, ms: u64) -> bool {
    !matches!(
        rx.recv_timeout(Duration::from_millis(ms)),
        Err(mpsc::RecvTimeoutError::Timeout)
    )
}

fn run(app: &AppHandle, rx: mpsc::Receiver<()>) {
    unsafe {
        if CoInitializeEx(None, COINIT_MULTITHREADED).is_err() {
            status(app, WAITING);
            return;
        }
        loop {
            let result = capture(app, &rx);
            emit_frame(app, MusicFrame::default());
            if result.is_ok() {
                break;
            }
            status(app, WAITING);
            if stopped(&rx, 1000) {
                break;
            }
        }
        CoUninitialize();
    }
}

unsafe fn endpoint_id(device: &IMMDevice) -> Result<String> {
    let raw = device.GetId()?;
    let id = raw.to_string();
    CoTaskMemFree(Some(raw.0.cast()));
    Ok(id?)
}

unsafe fn capture(app: &AppHandle, rx: &mpsc::Receiver<()>) -> Result<()> {
    let devices: IMMDeviceEnumerator = CoCreateInstance(&MMDeviceEnumerator, None, CLSCTX_ALL)?;
    let device = devices.GetDefaultAudioEndpoint(eRender, eMultimedia)?;
    let id = endpoint_id(&device)?;
    let client: IAudioClient = device.Activate(CLSCTX_ALL, None)?;
    // Request a known sample layout. The shared audio engine converts the endpoint mix.
    let format = WAVEFORMATEX {
        wFormatTag: 3,
        nChannels: 2,
        nSamplesPerSec: 48000,
        nAvgBytesPerSec: 384000,
        nBlockAlign: 8,
        wBitsPerSample: 32,
        cbSize: 0,
    };
    client.Initialize(
        AUDCLNT_SHAREMODE_SHARED,
        AUDCLNT_STREAMFLAGS_LOOPBACK
            | AUDCLNT_STREAMFLAGS_AUTOCONVERTPCM
            | AUDCLNT_STREAMFLAGS_SRC_DEFAULT_QUALITY,
        2_000_000,
        0,
        &format,
        None,
    )?;
    let reader: IAudioCaptureClient = client.GetService()?;
    client.Start()?;
    status(app, RUNNING);
    let mut analyzer = MusicAnalyzer::new();
    let mut publisher = FramePublisher::new();
    let mut low = [0.0f32; 2];
    let alpha = 1.0 - (-2.0 * std::f32::consts::PI * 120.0 / 48000.0).exp();
    let mut last_poll = Instant::now();
    let mut last_device_check = last_poll;
    while !stopped(rx, if analyzer.cheap() { 100 } else { 20 }) {
        let now = Instant::now();
        if last_device_check.elapsed() >= Duration::from_secs(1) {
            let current = devices.GetDefaultAudioEndpoint(eRender, eMultimedia)?;
            if endpoint_id(&current)? != id {
                return Err(Error::from_hresult(AUDCLNT_E_DEVICE_INVALIDATED));
            }
            last_device_check = now;
        }
        let mut energy = 0.0;
        let mut bass_energy = 0.0;
        let mut count = 0usize;
        while reader.GetNextPacketSize()? > 0 {
            let (mut ptr, mut frames, mut flags) = (std::ptr::null_mut(), 0, 0);
            reader.GetBuffer(&mut ptr, &mut frames, &mut flags, None, None)?;
            let samples = frames as usize * 2;
            if flags & AUDCLNT_BUFFERFLAGS_SILENT.0 as u32 != 0 {
                low = [0.0; 2];
            } else if !ptr.is_null() {
                // WASAPI owns this interleaved float buffer until ReleaseBuffer.
                let audio = std::slice::from_raw_parts(ptr.cast::<f32>(), samples);
                for pair in audio.chunks_exact(2) {
                    for ch in 0..2 {
                        let x = pair[ch];
                        low[ch] += alpha * (x - low[ch]);
                        energy += x * x;
                        bass_energy += low[ch] * low[ch];
                    }
                }
            }
            count += samples;
            reader.ReleaseBuffer(frames)?;
        }
        // Idle endpoints can stop delivering packets entirely.
        let n = count.max(1) as f32;
        let elapsed = (now - last_poll).as_millis().min(u32::MAX as u128) as u32;
        last_poll = now;
        if let Some(frame) = analyzer.push(
            (energy / n).sqrt(),
            (bass_energy / n).sqrt(),
            false,
            elapsed,
        ) {
            publisher.publish(app, frame);
        }
    }
    client.Stop()?;
    Ok(())
}
