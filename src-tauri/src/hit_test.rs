/// The 2D teddy's head and ears, in pet-local fractions (0..1 of the pet window).
/// The round skull sits higher than the cat oval, and the ears stick above that.
pub fn bear_head_captures_cursor(rx: f64, ry: f64, is_108: bool) -> bool {
    let (lw, lh, cx, top) = if is_108 {
        (540.0, 456.0, 278.0, 66.0)
    } else {
        (420.0, 440.0, 196.0, 82.0)
    };
    let head_y = top + 0.24 * 226.0;
    let inside = |lx: f64, ly: f64, erx: f64, ery: f64| {
        let dx = (rx - lx) / erx;
        let dy = (ry - ly) / ery;
        dx * dx + dy * dy <= 1.0
    };
    if inside(cx / lw, (head_y - 8.0) / lh, 70.0 / lw, 60.0 / lh) {
        return true;
    }
    for side in [-1.0, 1.0] {
        if inside(
            (cx + side * 46.0) / lw,
            (head_y - 62.0) / lh,
            27.0 / lw,
            27.0 / lh,
        ) {
            return true;
        }
    }
    false
}

/// True when the cursor is inside a status control: 收起, a bubble, the collapsed
/// pill, or its tooltip. Fractions are of the whole window, not the bottom-anchored
/// pet box, because the stack sits in the headroom above the ears.
pub fn status_bubble_captures_cursor(rects: &[[f64; 4]], rx: f64, ry: f64) -> bool {
    rects.iter().any(|rect| {
        let [left, top, right, bottom] = *rect;
        rx >= left && rx <= right && ry >= top && ry <= bottom
    })
}

/// Click-through decision for the pet window.
///
/// Bubble controls are clickable on their own. They do not count as the pet
/// silhouette, so a press on 收起 cannot start a scruff-drag. A locked pet
/// (click-through lock, Alt not held) stays click-through, including the bubbles.
pub fn cursor_should_ignore(
    over_interactive: bool,
    over_bubble: bool,
    effective_locked: bool,
    force_capture: bool,
    win7_ulw: bool,
) -> bool {
    if force_capture {
        false
    } else if effective_locked {
        true
    } else if win7_ulw {
        false
    } else {
        !(over_interactive || over_bubble)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// The 收起 button after the window grows upward: a short strip in the top band,
    /// well above the bottom-anchored bear.
    fn collapse_button() -> [f64; 4] {
        [0.62, 0.08, 0.78, 0.14]
    }

    #[test]
    fn collapse_button_in_the_headroom_captures_the_cursor() {
        let rects = [collapse_button()];
        assert!(status_bubble_captures_cursor(&rects, 0.70, 0.11));
        assert!(status_bubble_captures_cursor(&rects, 0.62, 0.08));
        assert!(status_bubble_captures_cursor(&rects, 0.78, 0.14));
    }

    #[test]
    fn transparent_corner_and_empty_list_stay_click_through() {
        let rects = [collapse_button(), [0.40, 0.18, 0.72, 0.46]];
        assert!(!status_bubble_captures_cursor(&rects, 0.02, 0.02));
        assert!(!status_bubble_captures_cursor(&rects, 0.90, 0.90));
        assert!(!status_bubble_captures_cursor(&rects, 0.61, 0.11));
        assert!(!status_bubble_captures_cursor(&[], 0.70, 0.11));
    }

    #[test]
    fn bubble_hit_is_clickable_without_counting_as_the_silhouette() {
        assert!(!cursor_should_ignore(false, true, false, false, false));
        assert!(!cursor_should_ignore(true, false, false, false, false));
        assert!(cursor_should_ignore(false, false, false, false, false));
    }

    #[test]
    fn locked_pet_ignores_bubbles_unless_a_capture_is_already_active() {
        assert!(cursor_should_ignore(false, true, true, false, false));
        assert!(cursor_should_ignore(true, false, true, false, false));
        assert!(!cursor_should_ignore(false, true, true, true, false));
    }

    #[test]
    fn bear_ears_and_crown_capture_but_the_corner_does_not() {
        // Left ear center on the 65-key frame: (196-46)/420, (136.24-62)/440.
        assert!(super::bear_head_captures_cursor(150.0 / 420.0, 74.24 / 440.0, false));
        assert!(super::bear_head_captures_cursor(242.0 / 420.0, 74.24 / 440.0, false));
        // Crown, above the old cat oval.
        assert!(super::bear_head_captures_cursor(196.0 / 420.0, 86.0 / 440.0, false));
        // Transparent corner, and the belly well below the head.
        assert!(!super::bear_head_captures_cursor(0.02, 0.02, false));
        assert!(!super::bear_head_captures_cursor(196.0 / 420.0, 250.0 / 440.0, false));
        // 108-key frame uses the wider logical size.
        let head_y = 66.0 + 0.24 * 226.0;
        assert!(super::bear_head_captures_cursor(
            (278.0 - 46.0) / 540.0,
            (head_y - 62.0) / 456.0,
            true,
        ));
    }

    #[test]
    fn win7_layered_window_stays_interactive_outside_the_lock() {
        assert!(!cursor_should_ignore(false, false, false, false, true));
        assert!(cursor_should_ignore(false, true, true, false, true));
    }
}
