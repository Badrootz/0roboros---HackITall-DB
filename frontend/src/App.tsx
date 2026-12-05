import Bank from './pages/Bank'
import Home from './pages/Home'
import Judge from './pages/Judge'
import Phone from './pages/Phone'
import Play from './pages/Play'

// Tiny path router (full page loads between pages are fine for a demo).
// In prod FastAPI must serve index.html for these paths (SPA fallback, P1).
const ROUTES: Record<string, () => React.JSX.Element> = {
  '/bank': Bank,
  '/play': Play,
  '/judge': Judge,
  '/phone': Phone, // test stand-in for the Android app
}

export default function App() {
  const Page = ROUTES[location.pathname.replace(/\/$/, '')] ?? Home
  return <Page />
}
