// Firebase's native client configuration is supplied by the build environment.
// Keep signing keys and Firebase service-account credentials on the server.
const productionHost = 'prod.bhidne-ho.lfactorial.com';
const productionLinks = process.env.EXPO_PUBLIC_WEB_URL === `https://${productionHost}`;

module.exports = ({config}) => ({
  ...config,
  ios: {
    ...config.ios,
    ...(productionLinks ? {associatedDomains: [`applinks:${productionHost}`]} : {}),
  },
  android: {
    ...(productionLinks && process.env.BHIDNE_ANDROID_APPLICATION_ID ? {
      intentFilters: [{
        action: 'VIEW',
        autoVerify: true,
        category: ['BROWSABLE', 'DEFAULT'],
        data: [{scheme: 'https', host: productionHost, path: '/verify-email/'}],
      }],
    } : {}),
    ...config.android,
    ...(process.env.BHIDNE_ANDROID_APPLICATION_ID ? {package:process.env.BHIDNE_ANDROID_APPLICATION_ID} : {}),
    ...(process.env.GOOGLE_SERVICES_JSON ? {googleServicesFile:process.env.GOOGLE_SERVICES_JSON} : {}),
  },
});
