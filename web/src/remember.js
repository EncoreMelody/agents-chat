// A setting of this browser that stays when the page is loaded again.
import { useEffect, useState } from "react";

export function remember(key, start) {
  const [v, set] = useState(() => { try { return JSON.parse(localStorage.getItem(key)) ?? start; } catch { return start; } });
  useEffect(() => { localStorage.setItem(key, JSON.stringify(v)); }, [v]);
  return [v, set];
}
