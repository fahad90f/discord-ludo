import { useEffect, useState } from 'react';

const QUERY = '(max-aspect-ratio: 1/1)';

/** True while the window is taller than it is wide (phones, narrow panels). */
export function useTall(): boolean {
  const [tall, setTall] = useState(() => matchMedia(QUERY).matches);
  useEffect(() => {
    const media = matchMedia(QUERY);
    const update = () => setTall(media.matches);
    media.addEventListener('change', update);
    return () => media.removeEventListener('change', update);
  }, []);
  return tall;
}
