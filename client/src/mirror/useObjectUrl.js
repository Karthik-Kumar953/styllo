import { useEffect, useState } from "react";

/**
 * A temporary preview URL owned by the component that displays it.
 * Created when the blob appears, revoked when the blob changes or the
 * component unmounts, so a URL is never revoked while still on screen and
 * never outlives its viewer.
 */
export function useObjectUrl(blob) {
  const [url, setUrl] = useState(null);

  useEffect(() => {
    if (!blob) {
      setUrl(null);
      return undefined;
    }
    const next = URL.createObjectURL(blob);
    setUrl(next);
    return () => URL.revokeObjectURL(next);
  }, [blob]);

  return url;
}
