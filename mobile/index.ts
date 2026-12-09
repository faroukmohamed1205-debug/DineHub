import { registerRootComponent } from 'expo';
import { I18nManager, Platform } from 'react-native';
import App from './src/App';

if (Platform.OS === 'web' && typeof document !== 'undefined') {
  document.documentElement.lang = 'ar-EG';
  document.documentElement.dir = 'rtl';
} else if (Platform.OS !== 'web') {
  I18nManager.allowRTL(true);
  I18nManager.forceRTL(true);
}
registerRootComponent(App);
