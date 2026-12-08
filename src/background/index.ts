// Service worker: only opens the side panel when the toolbar icon is clicked.
// No timers, no alarms, no network: nothing runs unless the user acts.
chrome.runtime.onInstalled.addListener(() => {
  void chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true })
})
