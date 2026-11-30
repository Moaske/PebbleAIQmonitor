# Pebble AQI monitor
Air Quality and Pollen monitor for Pebble Time 2 (Emery)

## Features
- Main screen with current PM2.5, PM10, NO2, Ozone (O3) polutant values as wel as Temperature and UV Index at the current location (shown on top) and at the bottom the general European Air Quality Index
- Background of cells changes colours according to EU threshold values (severity)
- Forecast screen with 24hr hourly forecast for each polutant, scrollable with both touch and buttons. The cells use the same severity colours as the main screen
- Pollen screen with general Pollen warning atop and a 24hr forecast graph split into Weeds, Grasses and Trees (Europe only!)
- Light and dark mode, selectable in the settings
- Touch support through the system's touch navigation (action bar taps, swipe scrolling, swipe left to right for back)
- Settings page (Clay) for the theme and the data source<br><br>

<img src="https://github.com/Moaske/PebbleAIQmonitor/blob/main/docs/main.png"></img>&nbsp;&nbsp;&nbsp;<img src="https://github.com/Moaske/PebbleAIQmonitor/blob/main/docs/main_dark.png"></img>&nbsp;&nbsp;&nbsp;<img src="https://github.com/Moaske/PebbleAIQmonitor/blob/main/docs/main_poor.png">&nbsp;&nbsp;&nbsp;<img src="https://github.com/Moaske/PebbleAIQmonitor/blob/main/docs/forecast.png">&nbsp;&nbsp;&nbsp;<img src="https://github.com/Moaske/PebbleAIQmonitor/blob/main/docs/forecast_dark.png">&nbsp;&nbsp;&nbsp;<img src="https://github.com/Moaske/PebbleAIQmonitor/blob/main/docs/pollen.png">

## Settings
- **Background**: Light or Dark. The severity colours are identical in both.
- **Data source**:
  - *OpenMeteo plugin* (default) takes everything from the [OpenMeteo plugin](https://apps.repebble.com/openmeteo_13d06d4a933e4bbab47c8756) in the Pebble app: place name, current readings, the 24 hour forecast and the pollen graph. It needs plugin version 1.3 or newer. The settings page shows whether the plugin was found.
  - If the plugin is missing, outdated or does not answer, the app falls back to Open-Meteo directly, so it keeps working without it.
  - *Open-Meteo direct* never uses the plugin.

## Data
Data comes from https://open-meteo.com (directly, or through the OpenMeteo plugin) and should provide worldwide coverage. The threshold values for the colouring of the boxes (severity) are according to EU norms, and so is the general EAQI index at the bottom (which is constructed from the other polutants so should again work worldwide, just EU norms). When using Open-Meteo directly, the location is resolved to a name by a BigDataCloud reverse geoloc call.
Pollen data is ONLY available in the EU, AND only during pollen season. It will show 'No data available at this time' if nothing comes in (for your location).

This Pebble app needs colours, so that's why I only target Emery with this one.

Fully coded with Claude and CloudPebble
