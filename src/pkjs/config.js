// AQI Monitor settings page (Clay). Exported as a function because the plugin
// status line depends on what the phone has detected:
//   opts.pluginStatus  'ok' | 'outdated' | 'missing' | 'error' | 'unsupported' | 'unknown'
//   opts.pluginUrl     where the "Get the plugin" button points

function pluginStatusHtml(status, url) {
  var box = 'border-radius:6px;padding:10px 12px;margin:0 0 4px;font-size:14px;line-height:1.4;';
  var button = 'display:inline-block;margin-top:8px;padding:8px 14px;border-radius:6px;' +
               'background:#ff4700;color:#fff;font-weight:bold;text-decoration:none;';
  if (status === 'ok') {
    return '<div style="' + box + 'background:#1f3d24;color:#9be7a8;">' +
           '&#9679; OpenMeteo plugin detected. AQI Monitor uses it for all its data.</div>';
  }
  if (status === 'outdated') {
    return '<div style="' + box + 'background:#4a3a14;color:#ffd98a;">' +
           '&#9679; OpenMeteo plugin found, but it is too old for AQI Monitor (it needs version 1.3, with hourly air quality and pollen). ' +
           'AQI Monitor is using Open-Meteo directly until you update it.' +
           '<br><a style="' + button + '" href="' + url + '">Update the plugin</a></div>';
  }
  if (status === 'error') {
    return '<div style="' + box + 'background:#4a3a14;color:#ffd98a;">' +
           '&#9679; The OpenMeteo plugin reported a problem (check its permissions in the Pebble app). ' +
           'AQI Monitor is using Open-Meteo directly.</div>';
  }
  if (status === 'unsupported') {
    return '<div style="' + box + 'background:#333;color:#ccc;">' +
           '&#9679; This Pebble app version (or the emulator) has no plugin support. ' +
           'AQI Monitor is using Open-Meteo directly.</div>';
  }
  if (status === 'missing') {
    return '<div style="' + box + 'background:#333;color:#ccc;">' +
           '&#9679; OpenMeteo plugin not found. AQI Monitor is using Open-Meteo directly.' +
           '<br><a style="' + button + '" href="' + url + '">Get the OpenMeteo plugin</a></div>';
  }
  return '<div style="' + box + 'background:#333;color:#ccc;">' +
         '&#9679; Plugin status unknown yet. Open AQI Monitor on your watch once, then come back here.' +
         '<br><a style="' + button + '" href="' + url + '">Get the OpenMeteo plugin</a></div>';
}

module.exports = function (opts) {
  return [
    {
      "type": "heading",
      "defaultValue": "AQI Monitor Settings"
    },
    {
      "type": "section",
      "items": [
        { "type": "heading", "defaultValue": "Data source" },
        { "type": "text", "defaultValue": pluginStatusHtml(opts.pluginStatus, opts.pluginUrl) },
        {
          "type": "select",
          "messageKey": "DataSource",
          "label": "Data source",
          "defaultValue": "auto",
          "description": "OpenMeteo plugin (version 1.3 or newer) supplies all data when it is installed and falls back to Open-Meteo directly when it is not.",
          "options": [
            { "label": "OpenMeteo plugin (recommended)", "value": "auto" },
            { "label": "Open-Meteo direct", "value": "direct" }
          ]
        }
      ]
    },
    {
      "type": "section",
      "items": [
        { "type": "heading", "defaultValue": "Appearance" },
        {
          "type": "select",
          "messageKey": "Theme",
          "label": "Background",
          "defaultValue": "light",
          "description": "Dark flips the background and normal text. The severity colours stay the same.",
          "options": [
            { "label": "Light", "value": "light" },
            { "label": "Dark", "value": "dark" }
          ]
        }
      ]
    },
    {
      "type": "submit",
      "defaultValue": "Save"
    }
  ];
};