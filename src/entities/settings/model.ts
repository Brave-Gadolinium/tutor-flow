export interface AppSettings {
  id: "app";
  reminderMinutes: number;
  reminderMode: "banner-and-browser" | "banner" | "browser";
  timeFormat: "24h" | "12h";
}

export const defaultSettings: AppSettings = {
  id: "app",
  reminderMinutes: 10,
  reminderMode: "banner-and-browser",
  timeFormat: "24h",
};

