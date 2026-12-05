# Light Captcha (prototype)

Standalone page, not wired into the app or backend yet. Open `index.html` on HTTPS or localhost
(camera needs a secure context), e.g. `python -m http.server 8080` here → http://localhost:8080.

- The screen flashes random colours (300–800 ms each) while you follow 3 random commands:
  gestures (peace, like, fist, …), raise your hand above your head, blink twice.
- **Reflection check:** the colour measured on your face (forehead + cheeks, MediaPipe Face Landmarker)
  must follow the colour the screen emits (correlation ≥ 0.25 after removing slow drift, with camera lag
  searched up to 15 frames). A replayed video or a deepfake on another screen doesn't light up with our
  random colours.
- Gesture must not already be shown when the command appears (anti-replay), and must be held 6 frames.

Uses MediaPipe tasks-vision from jsDelivr and the models from Google storage (internet needed).
Turn screen brightness to max; a bright room weakens the reflection.
