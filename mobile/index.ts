import { registerRootComponent } from 'expo'

// Defines the background location task. Must run before the app registers, because Android can
// wake the JS runtime in the background just to deliver locations to this task.
import './src/location'

import App from './App'

// registerRootComponent calls AppRegistry.registerComponent('main', () => App);
// It also ensures that whether you load the app in Expo Go or in a native build,
// the environment is set up appropriately
registerRootComponent(App)
