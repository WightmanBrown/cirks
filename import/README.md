# import/

Put the CSV files you want to load into CIRKS in this folder — for example the
sheets of `docs/templates/CIRKS-organisation-capture.xlsx`, each saved as
*CSV UTF-8* under the file name shown on the workbook's *Read me* sheet.

The tools container (`docker compose run --rm tools`) sees this folder, read-only, as `/import`; the app container does not see it at all. Load it with:

```bash
docker compose run --rm tools node riskapp/db/import.js /import --dry-run   # check first, writes nothing
docker compose run --rm tools node riskapp/db/import.js /import --password '<starting password>'   # load
```

Files here are never committed (see `.gitignore`), and nothing in CIRKS writes
to this folder. Remove the files when you have finished — the users file can
hold initial passwords. See `docs/INSTALL.md`.
