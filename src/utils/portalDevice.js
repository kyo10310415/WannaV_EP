function portalDevice(req) {
  const agent = req.get('User-Agent') || '';
  if (/smart[- ]?tv|hbbtv|googletv|\b(?:tv|aft\w+|oculusbrowser|watch|automotive|xbox|playstation)\b/i.test(agent)) {
    return 'unknown';
  }
  if (/\b(?:iPad|Tablet|PlayBook|Kindle|Silk)\b/i.test(agent) ||
      (/\bMacintosh\b/i.test(agent) && req.get('X-Portal-Multitouch') === '1')) {
    return 'tablet';
  }
  if (/\b(?:iPhone|iPod|Windows Phone|Mobile)\b/i.test(agent)) return 'phone';
  if (/\bAndroid\b/i.test(agent)) return 'tablet';
  if (/\b(?:Windows NT|Macintosh|X11|CrOS|Linux x86_64|Linux i686)\b/i.test(agent)) return 'desktop';
  return 'unknown';
}

module.exports = portalDevice;
