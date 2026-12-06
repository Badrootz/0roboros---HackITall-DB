// The game runs in a WebView on /play (owned by P2): playUrl(session) or onboardingUrl(kind) from api.ts.
// The device token is injected as window.OROBOROS before the page loads — never put in the URL (docs/API.md).
import { useMemo, useState } from 'react'
import { StyleSheet, View } from 'react-native'
import { WebView, type WebViewMessageEvent } from 'react-native-webview'
import type { PlayMessage } from '../api'
import { Button, ErrorText, Screen } from '../ui'

export default function Play({
  uri,
  token,
  onDone,
  onCancel,
  showCancel = true,
  onLog,
}: {
  uri: string
  token: string
  onDone: (msg: PlayMessage) => void
  onCancel: () => void
  /** false = the page has its own Back (demo games); the button still shows if the page fails to load */
  showCancel?: boolean
  /** demo games only: every round (input + server answer) is captured in the page and handed here */
  onLog?: (round: Record<string, unknown>) => void
}) {
  const [error, setError] = useState('')
  const inject = useMemo(
    () => `window.OROBOROS = ${JSON.stringify({ token })};
${DARK_BACKGROUND}
${__DEV__ ? CONSOLE_BRIDGE : ''}
${onLog ? FETCH_LOGGER : ''}
true;`,
    [token, onLog],
  )

  function onMessage(e: WebViewMessageEvent) {
    try {
      const msg = JSON.parse(e.nativeEvent.data) as
        | PlayMessage
        | { type: 'log'; level: string; text: string }
        | { type: 'game-log'; [k: string]: unknown }
      if (msg.type === 'log') return console.log(`[webview ${msg.level}] ${msg.text}`)
      if (msg.type === 'game-log') {
        const { type: _, ...round } = msg
        return onLog?.(round)
      }
      if (msg.type === 'done' || msg.type === 'error') onDone(msg)
    } catch {
      /* ignore messages that are not ours */
    }
  }

  return (
    <Screen style={{ padding: 0, paddingTop: 36, gap: 0 }}>
      <WebView
        source={{ uri }}
        style={{ flex: 1, backgroundColor: '#000' }} // no white flash while the page loads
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
      {(showCancel || error) && (
        <View style={styles.bar}>
          <ErrorText>{error}</ErrorText>
          <Button title="Cancel" kind="secondary" onPress={onCancel} />
        </View>
      )}
    </Screen>
  )
}

const styles = StyleSheet.create({ bar: { padding: 16, gap: 8 } })

// The app is dark, but app.json says userInterfaceStyle "light", so the WebView tells the page "light"
// and the page (Tailwind dark: = @media prefers-color-scheme) shows white. Make the page see dark mode:
// matchMedia answers dark, and the stylesheets' dark-mode rules are switched on (light-only ones off).
const DARK_BACKGROUND = `(function () {
  var style = document.createElement('style');
  style.textContent = ':root{color-scheme:dark}html,body{background:#000;color:#fff}';
  (document.head || document.documentElement).appendChild(style);
  var mm = window.matchMedia.bind(window);
  window.matchMedia = function (q) {
    var r = mm(q);
    if (/prefers-color-scheme/.test(q)) {
      var dark = /dark/.test(q);
      return { matches: dark, media: q, onchange: null,
        addListener: function () {}, removeListener: function () {},
        addEventListener: function () {}, removeEventListener: function () {}, dispatchEvent: function () { return false; } };
    }
    return r;
  };
  var fix = function (rules) {
    for (var i = 0; rules && i < rules.length; i++) {
      var r = rules[i];
      if (r.media && /prefers-color-scheme/.test(r.media.mediaText)) {
        r.media.mediaText = /dark/.test(r.media.mediaText) ? 'all' : 'not all';
      }
      if (r.cssRules) fix(r.cssRules);
    }
  };
  var fixAll = function () {
    for (var i = 0; i < document.styleSheets.length; i++) {
      try { fix(document.styleSheets[i].cssRules); } catch (e) {}
    }
  };
  document.addEventListener('DOMContentLoaded', fixAll);
  window.addEventListener('load', fixAll);
  var pending = false; // new stylesheets can arrive later (lazy chunks); re-check at most every 200 ms
  new MutationObserver(function () {
    if (pending) return;
    pending = true;
    setTimeout(function () { pending = false; fixAll(); }, 200);
  }).observe(document.documentElement, { childList: true, subtree: true });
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

// Demo games only: wraps the page's fetch so each round's challenge, raw telemetry and the server's full
// answer (verdict, human_score, every signal) come back as a 'game-log' message — the games stay unchanged.
// Find the zone has no server scorer yet: it fires 'oroboros-local-result' with its own result + frames.
const FETCH_LOGGER = `(function () {
  var game = new URLSearchParams(location.search).get('game');
  var send = function (rec) {
    rec.type = 'game-log'; rec.game = game; rec.at = new Date().toISOString();
    window.ReactNativeWebView.postMessage(JSON.stringify(rec));
  };
  var challenge = null;
  var orig = window.fetch.bind(window);
  window.fetch = function (input, init) {
    var url = typeof input === 'string' ? input : (input && (input.url || input.href)) || '';
    return orig(input, init).then(function (res) {
      try {
        if (url.indexOf('/api/challenge') >= 0) {
          res.clone().json().then(function (c) { challenge = c; }).catch(function () {});
        } else if (url.indexOf('/api/verify') >= 0 && init && typeof init.body === 'string') {
          var body = JSON.parse(init.body);
          res.clone().json().then(function (v) {
            send({ challenge: challenge, telemetry: body.telemetry, verdict: v });
          }).catch(function () {});
        }
      } catch (e) {}
      return res;
    });
  };
  window.addEventListener('oroboros-local-result', function (e) { send(e.detail || {}); });
})();`
