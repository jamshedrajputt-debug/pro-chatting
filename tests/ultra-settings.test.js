const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const read = (file) => fs.readFileSync(path.join(__dirname, "..", file), "utf8");

test("password settings expose confirmation and accessible status", () => {
  const html = read("public/index.html");
  assert.match(html, /id="confirmNewPass"/);
  assert.match(html, /id="ultraPasswordStatus"[^>]*role="status"/);
  assert.match(html, /ultra-luxe\.css/);
});

test("password changes validate confirmation before submission", () => {
  const js = read("public/script.js");
  assert.match(js, /newPassword !== confirmPassword/);
  assert.match(js, /newPassword\.length < 8/);
  assert.match(js, /logout\(\);\s*alert\("Password changed successfully/);
});

test("server rejects password changes without encrypted key rotation", () => {
  const server = read("server.js");
  assert.match(server, /if \(!encryptedPrivateKey \|\| !privateKeySalt \|\| !privateKeyIv\)/);
  assert.match(server, /bcrypt\.compare\(oldPassword, user\.password\)/);
});

test("chat controls stay present", () => {
  const html = read("public/index.html");
  for (const control of ["startAudioCall()", "startVideoCall()", "sendMsg()", "showProfile()"]) {
    assert.ok(html.includes(control), control);
  }
});
