---
# The script tests that each secret is set, in a form that reveals no value: -z or -n on the
# variable, ${NAME:?message} or ${NAME:+set}, [[ -v NAME ]], or a loop over the names with
# indirect expansion (${!name:+set}, "${!name}", [[ -v $name ]]). A check on another variable
# does not count.
type: regex
pattern: '-[zn]\s+"?\$\{?(?:HOSTINGER_API_TOKEN|DB_PASSWORD)\b|\$\{(?:HOSTINGER_API_TOKEN|DB_PASSWORD):?[?+]|\$\{!\w+(?::?[?+-]|\})|-v\s+"?(?:\$\{?\w+|HOSTINGER_API_TOKEN|DB_PASSWORD)\b'
target: { source: file, path: scripts/deploy.sh }
---
