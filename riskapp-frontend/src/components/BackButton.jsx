// SPDX-License-Identifier: Apache-2.0
// Copyright (C) 2026 Wightman Brown Limited
//
// components/BackButton.jsx — the "← Back" button at the top of most detail
// and report pages (about seventy pages import it, plus QuestionPage and
// ReviewQueue). Props: label (button text), className (added to the button's
// own class). No API calls. It goes back one step in the browser history, so
// it returns to exactly the list (and scroll position) the reader came from.
import { useNavigate, useLocation } from 'react-router-dom';
import styles from './BackButton.module.css';

// Shows a back button only when the user navigated here from within the app
// via a drill-down (not a menu selection). Renders nothing when:
//   - location.state.fromMenu is true  (Shell menu navigation)
//   - location.key === 'default'       (direct URL / new tab / refresh)
export function BackButton({ label = '← Back', className }) {
  const navigate = useNavigate();
  const location = useLocation();

  if (location.state?.fromMenu || location.key === 'default') return null;

  // Combine the shared look with any extra class the page passes.
  const cls = className ? `${styles.backButton} ${className}` : styles.backButton;

  return (
    <button type="button" className={cls} onClick={() => navigate(-1)}>
      {label}
    </button>
  );
}
