# Rebuilds functions/_board_photos.js from assets/boards/pdf/*.jpg (the photos in the job-ad PDF). Run from the repo root.
import base64
out = ["/* The board photos for the job-ad PDF (assets/boards/pdf/<board>.jpg), built into the server code so a PDF never depends on",
       "   fetching a file from the site. Regenerate if those JPEGs change: python3 deploy/board_photos.py (or base64 them by hand). */",
       "export const BOARD_PHOTOS = {"]
for s in ["youth", "newcomer", "aboriginal", "jobsforall"]:
    out.append(f'  {s}: "{base64.b64encode(open(f"assets/boards/pdf/{s}.jpg", "rb").read()).decode()}",')
out.append("};")
open("functions/_board_photos.js", "w").write("\n".join(out) + "\n")
