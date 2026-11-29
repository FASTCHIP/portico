#!/bin/sh
# Run only as the Linux target administrator, on a host with a reviewed local-password-only sudo/PAM stack.
# This installer does NOT create a sudoers rule, change PAM, add users to groups or accept a remote password.
set -eu
[ "$(id -u)" = 0 ]; [ -x /usr/bin/sudo ]; [ -x /usr/bin/python3 ]; [ -x /usr/bin/openssl ];[ -d /run/systemd/system ]; umask 077
here=$(CDPATH='' cd -- "$(dirname -- "$0")" && pwd)
getent group portico-ops >/dev/null || groupadd --system portico-ops
install -d -o root -g root -m 0755 /usr/local/libexec /etc/portico-sudo
install -o root -g root -m 0755 "$here/service.py" /usr/local/libexec/portico-sudo-service
install -o root -g root -m 0755 "$here/askpass.py" /usr/local/libexec/portico-askpass
/usr/local/libexec/portico-sudo-service --enroll-local-password-policy || { printf '%s\n' 'Enrollment refused: unsupported local password policy. Do not weaken PAM/MFA.' >&2; exit 1; }
if [ ! -f /etc/portico-sudo/helper.crt ] && [ ! -f /etc/portico-sudo/helper.key ]; then
 /usr/bin/openssl req -x509 -newkey ec -pkeyopt ec_paramgen_curve:P-256 -noenc -days 365 -subj /CN=portico-sudo.invalid -addext subjectAltName=DNS:portico-sudo.invalid -addext basicConstraints=critical,CA:TRUE -addext keyUsage=critical,digitalSignature,keyCertSign -addext extendedKeyUsage=serverAuth -keyout /etc/portico-sudo/helper.key -out /etc/portico-sudo/helper.crt
fi
[ -s /etc/portico-sudo/helper.key ];[ -s /etc/portico-sudo/helper.crt ]; chmod 0600 /etc/portico-sudo/helper.key;chmod 0644 /etc/portico-sudo/helper.crt
install -d -o root -g root -m 0711 /run/portico-asks
printf '%s\n' 'd /run/portico-asks 0711 root root -' > /etc/tmpfiles.d/portico-sudo.conf
install -o root -g root -m 0644 "$here/portico-sudo.socket" "$here/portico-sudo@.service" /etc/systemd/system/
systemctl daemon-reload; systemctl enable --now portico-sudo.socket
openssl x509 -in /etc/portico-sudo/helper.crt -noout -fingerprint -sha256
