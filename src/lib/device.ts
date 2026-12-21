/** A short, readable device name from a user-agent string, for the login monitor. The full string stays in the tooltip. */
export function describeDevice(userAgent: string | null): string {
  if (!userAgent) return 'Unknown device';
  const os = /Android/i.test(userAgent) ? 'Android' : /iPhone|iPad|iPod/i.test(userAgent) ? 'iOS' : /Windows/i.test(userAgent) ? 'Windows' : /Mac OS X|Macintosh/i.test(userAgent) ? 'macOS' : /Linux|X11/i.test(userAgent) ? 'Linux' : null;
  const browser = /Edg\//i.test(userAgent)
    ? 'Edge'
    : /OPR\/|Opera/i.test(userAgent)
      ? 'Opera'
      : /Firefox\//i.test(userAgent)
        ? 'Firefox'
        : /Chrome\/|CriOS\//i.test(userAgent)
          ? 'Chrome'
          : /Safari\//i.test(userAgent)
            ? 'Safari'
            : null;
  if (browser && os) return `${browser} on ${os}`;
  return browser ?? os ?? userAgent.slice(0, 40);
}

/** The reason on a failed login, in words. The PIN that was typed is never stored. */
export function describeLoginNote(note: string | null): string {
  switch (note) {
    case 'wrong_pin':
      return 'Wrong PIN';
    case 'unknown_user':
      return 'No such name';
    case 'inactive':
      return 'Account inactive';
    case 'locked':
      return 'Locked out after too many attempts';
    default:
      return note ?? '';
  }
}
