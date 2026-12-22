#!/usr/bin/env bash
# ecCodes (the library that reads the weather models' files) for the GitHub jobs. It is installed with the Python
# packages (eccodeslib in requirements.txt), so this normally only says which one it is. Should that ever fail to
# load, Ubuntu's own package is the way out: three tries, none allowed to hang.
set -uo pipefail
check() { python -c "import eccodes; print('ecCodes', eccodes.codes_get_api_version())"; }
check && exit 0
echo "ecCodes did not load from the Python packages: trying Ubuntu's"
for i in 1 2 3; do
  sudo timeout -k 5 90 apt-get -o DPkg::Lock::Timeout=30 update -qq || true
  sudo timeout -k 5 120 apt-get -o DPkg::Lock::Timeout=30 install -y -qq --no-install-recommends libeccodes0 libeccodes-data >/dev/null \
    && check && exit 0
  echo "try $i failed"; sleep 5
done
exit 1
