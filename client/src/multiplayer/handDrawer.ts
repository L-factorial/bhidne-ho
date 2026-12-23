import { useState } from 'react';

type Summary = { open: boolean; close: () => void };

// The summary temporarily covers the hand. Only tapping the tray changes the preference.
export function handDrawerControls(expanded: boolean, setExpanded: (value: boolean) => void, summary?: Summary) {
  const open = expanded && !summary?.open;
  return {
    open,
    toggle() {
      if (summary?.open) summary.close();
      setExpanded(!open);
    },
  };
}

export function useHandDrawer(initiallyExpanded: boolean, summary?: Summary) {
  const [expanded, setExpanded] = useState(initiallyExpanded);
  return handDrawerControls(expanded, setExpanded, summary);
}
