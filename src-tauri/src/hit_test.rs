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
    fn win7_layered_window_stays_interactive_outside_the_lock() {
        assert!(!cursor_should_ignore(false, false, false, false, true));
        assert!(cursor_should_ignore(false, true, true, false, true));
    }
}
