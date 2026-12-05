// The game runs in a WebView on {API_URL}/play?session=… (owned by P2). The device token is injected
// as window.OROBOROS before the page loads — never put in the URL (docs/API.md).
import { useMemo, useState } from 'react'
import { StyleSheet, View } from 'react-native'
import { WebView, type WebViewMessageEvent } from 'react-native-webview'
import type { ChallengeKind, PlayMessage } from '../api'
import { API_URL } from '../config'
import { Button, ErrorText, Screen } from '../ui'

export default function Play({
  sessionId,
  kind,
  token,
  onDone,
  onCancel,
}: {
  sessionId: string
  kind: ChallengeKind | null
  token: string
  onDone: (msg: PlayMessage) => void
  onCancel: () => void
}) {
  const [error, setError] = useState('')
  // kind comes from the claim response; without it /play falls back to tilt-ball
  const uri = `${API_URL}/play?session=${encodeURIComponent(sessionId)}${kind ? `&kind=${kind}` : ''}`
  const inject = useMemo(
    () => `window.OROBOROS = ${JSON.stringify({ token })};
${DARK_BACKGROUND}
${__DEV__ ? CONSOLE_BRIDGE : ''}
true;`,
    [token],
  )

  function onMessage(e: WebViewMessageEvent) {
    try {
      const msg = JSON.parse(e.nativeEvent.data) as PlayMessage | { type: 'log'; level: string; text: string }
      if (msg.type === 'log') return console.log(`[webview ${msg.level}] ${msg.text}`)
      if (msg.type === 'done' || msg.type === 'error') onDone(msg)
    } catch {
      /* ignore messages that are not ours */
    }
  }

  return (
    <Screen style={{ padding: 0, paddingTop: 36, gap: 0 }}>
      <WebView
        source={{ uri }}
        style={{ flex: 1 }}
        injectedJavaScriptBeforeContentLoaded={inject}
        onMessage={onMessage}
        javaScriptEnabled
        domStorageEnabled
        mediaPlaybackRequiresUserAction={false}
        allowsInlineMediaPlayback
        mediaCapturePermissionGrantType="grant"
        onError={(e) => setError(`Could not load the game: ${e.nativeEvent.description}`)}
        onHttpError={(e) => setError(`Game page returned ${e.nativeEvent.statusCode}`)}
      />
      <View style={styles.bar}>
        <ErrorText>{error}</ErrorText>
        <Button title="Cancel" kind="secondary" onPress={onCancel} />
      </View>
    </Screen>
  )
}

const styles = StyleSheet.create({ bar: { padding: 16, gap: 8 } })

// The page uses color-scheme: light dark — in dark mode its text is white, but the WebView
// background stays white. Give it a dark background so the text is readable.
const DARK_BACKGROUND = `(function () {
  var style = document.createElement('style');
  style.textContent = '@media (prefers-color-scheme: dark){html,body{background:#000}}';
  (document.head || document.documentElement).appendChild(style);
})();`

// Dev only: forward the page's console + uncaught errors to Metro's log (WebView has no visible console).
const CONSOLE_BRIDGE = `(function () {
  var send = function (level, args) {
    try {
      var text = Array.prototype.map.call(args, function (a) {
        if (a instanceof Error) return a.name + ': ' + a.message;
        return typeof a === 'string' ? a : JSON.stringify(a);
      }).join(' ');
      window.ReactNativeWebView.postMessage(JSON.stringify({ type: 'log', level: level, text: text }));
    } catch (e) {}
  };
  ['log', 'warn', 'error'].forEach(function (level) {
    var orig = console[level];
    console[level] = function () { send(level, arguments); orig.apply(console, arguments); };
  });
  window.addEventListener('error', function (e) { send('uncaught', [e.message + ' @' + e.filename + ':' + e.lineno]); });
  window.addEventListener('unhandledrejection', function (e) { send('rejection', [e.reason]); });
  var lastText = '';
  setInterval(function () {
    var t = (document.body && document.body.innerText || '').replace(/\\s+/g, ' ').slice(0, 200);
    if (t !== lastText) { lastText = t; send('page', [t]); }
  }, 1000);
  var gl2 = false;
  try { gl2 = !!document.createElement('canvas').getContext('webgl2'); } catch (e) {}
  send('log', ['webgl2=' + gl2 + ', dark=' + (window.matchMedia && matchMedia('(prefers-color-scheme: dark)').matches)]);
  send('log', ['bridge ready, mediaDevices=' + !!(navigator.mediaDevices && navigator.mediaDevices.getUserMedia) + ', secure=' + window.isSecureContext]);
})();`
