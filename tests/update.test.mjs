import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

// Run the actual installer with tiny fixtures in place of macOS tools and GitHub.
function fixture(t) {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "glass-update-"));
  t.after(() => fs.rmSync(home, { recursive: true, force: true }));
  const app = path.join(home, "T3 Code.app");
  const backup = path.join(home, ".t3/quota-ui-backups/T3_Code");
  const archive = path.join(home, "Library/Caches/t3code-updater/pending/T3-Code-0.1.16-arm64.zip");
  const write = (file, data) => {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, data, { mode: 0o755 });
  };
  const mock = (name, body) => write(path.join(home, "bin", name), "#!/bin/bash\nset -eu\n" + body);
  const digest = createHash("sha512").update("official").digest("base64");
  write(archive, "official");
  write(path.join(home, "latest-mac.yml"), `version: '0.1.16'
files:
  - url: T3-Code-0.1.16-x64.zip
    sha512: wrong
  - url: T3-Code-0.1.16-arm64.zip
    sha512: ${digest}
`);
  const plist = path.join(app, "Contents/Info.plist");
  const asar = path.join(app, "Contents/Resources/app.asar");
  write(plist, "0.1.15");
  write(asar, "old app");
  write(path.join(backup, "app.asar.orig"), "old backup");
  write(path.join(backup, "version.txt"), "0.1.15");
  mock("uname", 'if [[ "$1" == -s ]]; then echo Darwin; else echo arm64; fi');
  mock("plutil", 'if [[ "$2" == CFBundleIdentifier ]]; then echo com.t3tools.t3code; else cat "${!#}"; fi');
  mock("curl", `
    args="$*"
    while [[ "$1" != -o ]]; do shift; done
    case "$args" in
      *latest-mac.yml*) cp "$HOME/latest-mac.yml" "$2" ;;
      *T3-Code-0.1.16-arm64.zip*) echo downloaded >> "$HOME/network"; printf %s "$DOWNLOAD" > "$2" ;;
      *) exit 1 ;;
    esac`);
  mock("ditto", `
    if [[ "$1" == -x ]]; then
      out="\${!#}/T3 Code (Beta).app/Contents"
      mkdir -p "$out/Resources"
      echo "\${BUNDLE_VERSION:-0.1.16}" > "$out/Info.plist"
      echo clean > "$out/Resources/app.asar"
    else
      cp -R "$1" "$2"
    fi`);
  mock("codesign", `
    if [[ "$*" == *ARK85ZXQ4Z* && "$*" == *com.t3tools.t3code* ]]; then
      touch "$HOME/verified"
      [[ "$FAIL" != signature ]]
    elif [[ "\${!#}" == "$HOME/T3 Code.app" && "$FAIL" == final ]]; then exit 1; fi`);
  mock("xattr", "exit 0");
  mock("mv", 'if [[ "$FAIL" == backup && "$1" == */next ]]; then exit 1; fi; exec /bin/mv "$@"');
  mock("node", `
    [[ "$1" != -v ]] || exit 0
    [[ -f "$HOME/verified" && "$*" == *--require-core* && "$FAIL" != patch ]] || exit 1
    echo patched > "$3/Contents/Resources/app.asar"`);
  const run = (extra = {}) => spawnSync("bash", [fileURLToPath(new URL("../install.sh", import.meta.url)), "--update", "--app", app], {
    encoding: "utf8", env: { HOME: home, TMPDIR: home, PATH: home + "/bin:" + process.env.PATH, FAIL: "", DOWNLOAD: "official", ...extra },
  });
  const read = file => fs.readFileSync(file, "utf8").trim();
  return { home, run, read, asar, plist, backup, archive };
}

test("update verifies the matching cached release, patches and backs up the clean new version", t => {
  const { run, home, read, asar, backup } = fixture(t);
  const result = run();
  assert.equal(result.status, 0, result.stderr);
  assert.equal(read(asar), "patched");
  const bundled = path.join(path.dirname(asar), "t3-glass");
  for (const file of ["install.sh", "scripts/patch-asar.mjs", "scripts/stardust/v9-stardust.css"]) {
    assert.equal(read(path.join(bundled, file)), read(new URL("../" + file, import.meta.url)));
  }
  assert.equal(read(path.join(backup, "app.asar.orig")), "clean");
  assert.equal(read(path.join(backup, "version.txt")), "0.1.16");
  assert.equal(run().status, 0);
  assert.ok(!fs.existsSync(path.join(home, "network")));
});

test("update replaces corrupt cache input with a verified download", t => {
  const { run, home, read, archive } = fixture(t);
  fs.writeFileSync(archive, "corrupt");
  const result = run();
  assert.equal(result.status, 0, result.stderr);
  assert.equal(read(path.join(home, "network")), "downloaded");
});

for (const failure of ["checksum", "signature", "version", "patch", "final", "backup"]) {
  test(`update preserves app and backup on ${failure} failure`, t => {
    const { run, read, asar, plist, backup, archive } = fixture(t);
    if (failure === "checksum") fs.unlinkSync(archive);
    const result = run({ FAIL: failure, DOWNLOAD: "corrupt", BUNDLE_VERSION: failure === "version" ? "0.1.14" : "0.1.16" });
    assert.notEqual(result.status, 0);
    assert.equal(read(asar), "old app");
    assert.equal(read(plist), "0.1.15");
    assert.equal(read(path.join(backup, "app.asar.orig")), "old backup");
    assert.equal(read(path.join(backup, "version.txt")), "0.1.15");
  });
}

test("update refuses a downgrade without touching the installed version", t => {
  const { run, read, plist, home } = fixture(t);
  fs.writeFileSync(plist, "0.2.0");
  const result = run();
  assert.equal(result.status, 0, result.stderr);
  assert.equal(read(plist), "0.2.0");
  assert.ok(!fs.existsSync(path.join(home, "verified")));
});

test("required core hooks abort the patch before writing an incompatible ASAR", t => {
  const { asar } = fixture(t);
  const header = Buffer.from('{"files":{}}');
  const bytes = Buffer.concat([Buffer.alloc(16), header]);
  bytes.writeUInt32LE(8 + header.length, 4);
  bytes.writeUInt32LE(header.length, 12);
  fs.writeFileSync(asar, bytes);
  const app = path.resolve(asar, "../../..");
  const patcher = fileURLToPath(new URL("../scripts/patch-asar.mjs", import.meta.url));
  const result = spawnSync(process.execPath, [patcher, "--app", app, "--require-core"], { encoding: "utf8" });
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /Core hooks did not match/);
  assert.deepEqual(fs.readFileSync(asar), bytes);
});

test("in-app install must match the version the desktop updater offered", t => {
  const { run, read, plist, backup } = fixture(t);
  const result = run({ T3_GLASS_EXPECTED_VERSION: "0.1.17" });
  assert.notEqual(result.status, 0);
  assert.equal(read(plist), "0.1.15");
  assert.equal(read(path.join(backup, "version.txt")), "0.1.15");
});

test("desktop install waits for verified Glass update and only relaunches on success", async () => {
  const { patchDesktopUpdateBundle } = await import("../scripts/patch-asar.mjs");
  const src = `async function* install(downloadedVersion) {
    yield* electronUpdater.quitAndInstall({ isSilent: true, isForceRunAfter: true });
  }`;
  const patched = patchDesktopUpdateBundle(src, "en");
  assert.equal(patchDesktopUpdateBundle(patched, "en"), patched);
  const events = [];
  let fail = false;
  const electron = {
    app: { relaunch: () => events.push("relaunch"), quit: () => events.push("quit") },
    autoUpdater: { emit: name => events.push(name) },
  };
  const resourcesPath = "/Applications/Glass test.app/Contents/Resources";
  const execFile = (cmd, args, options, cb) => {
    assert.equal(cmd, "/bin/bash");
    assert.deepEqual(args, [resourcesPath + "/t3-glass/install.sh", "--update", "--app", "/Applications/Glass test.app", "--lang", "en"]);
    assert.equal(options.env.T3_GLASS_EXPECTED_VERSION, "0.1.17");
    events.push("install");
    cb(fail ? Error("failed") : null);
  };
  const install = new Function("require", "process", "environment", "mockUpdates", "policy", "tryPromise",
    "ElectronUpdaterQuitAndInstallError", "electronUpdater", patched + ";return install;")(
    id => id === "electron" ? electron : id === "node:path" ? path : id === "node:os" ? os : { execFile },
    { resourcesPath, env: {}, platform: "darwin" }, { platform: "darwin", appVersion: "0.1.16" }, false, {},
    async function* (effect) { try { await effect.try(); } catch (e) { throw effect.catch(e); } },
    Error, { *quitAndInstall() { events.push("native"); } },
  );
  await install("0.1.17").next();
  assert.deepEqual(events, ["install", "relaunch", "before-quit-for-update", "quit"]);
  events.length = 0;
  fail = true;
  await assert.rejects(install("0.1.17").next());
  assert.deepEqual(events, ["install"]);
  await install("0.1.17-nightly.123").next();
  assert.deepEqual(events, ["install", "native"]);
});
