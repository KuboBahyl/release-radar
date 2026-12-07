"""Settings (settings.json in the data folder)."""

import json
import os

APP_NAME = "Radar"
DEFAULT_DATA_DIR = os.path.expanduser("~/Library/Application Support/Radar")
OLD_DATA_DIR = os.path.expanduser("~/Library/Application Support/Digger")  # the app was called Digger before it was Radar

DB_NAME = "radar.sqlite3"
GMAIL_BACKUP = "radar-gmail-version.sqlite3"  # the database of the version that read releases from Gmail
# what these files were called before (renamed the first time Radar starts)
OLD_FILE_NAMES = (("digfeed.sqlite3", DB_NAME), ("digfeed-gmail-version.sqlite3", GMAIL_BACKUP))

DEFAULTS = {
    "profile_url": None,   # the Bandcamp fan profile whose follows make up Radar
    "port": 8765,
    "bpm_min": 100,        # tempos are halved or doubled to land in this range (87 and 174 are the same beat)
    "bpm_max": 200,
    "key_notation": "camelot",  # how keys are written: "camelot" (8A) or "musical" (Am)
}


class Settings:
    def __init__(self, data_dir):
        self.path = os.path.join(data_dir, "settings.json")
        self.data = dict(DEFAULTS)
        if os.path.exists(self.path):
            with open(self.path) as f:
                saved = json.load(f)
            self.data.update({k: v for k, v in saved.items() if k in DEFAULTS})

    def get(self, k):
        return self.data.get(k, DEFAULTS.get(k))

    def update(self, **kw):
        self.data.update({k: v for k, v in kw.items() if k in DEFAULTS})
        tmp = self.path + ".tmp"
        with open(tmp, "w") as f:
            json.dump(self.data, f, indent=2)
        os.replace(tmp, self.path)
