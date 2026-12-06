export function printVersionInfo() {
  window.getAppVersion = () => __BUILD_INFO__
  console.info('Local Party Next', __BUILD_INFO__)
}
