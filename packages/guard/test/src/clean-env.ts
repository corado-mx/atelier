// Clears credentials, git and hook variables before every test file, so no test reads the
// developer's real accounts or repository settings.

for (const name of Object.keys(process.env)) {
  if (/^(?:GH_|GITHUB_|GIT_|CLAUDE_|BWS_|HUSKY|LEFTHOOK)/.test(name))
    Reflect.deleteProperty(process.env, name);
}
