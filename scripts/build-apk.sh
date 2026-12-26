#!/bin/bash
# Builds build/expenses.apk with only the Android SDK tools, so nothing is downloaded.
set -euo pipefail
cd "$(dirname "$0")/.."
SDK="${ANDROID_HOME:-$HOME/Library/Android/sdk}"
export JAVA_HOME="${JAVA_HOME:-/Applications/Android Studio.app/Contents/jbr/Contents/Home}"
export PATH="$JAVA_HOME/bin:$PATH"
TOOLS=$(ls -d "$SDK"/build-tools/* | sort -V | tail -1)
PLATFORM=$(ls -d "$SDK"/platforms/android-* | sort -V | tail -1)/android.jar
KEY="$HOME/.android/debug.keystore"

rm -rf build && mkdir -p build/classes build/gen
"$TOOLS/aapt2" compile --dir android/res -o build/res.zip
"$TOOLS/aapt2" link -o build/base.apk -I "$PLATFORM" --manifest android/AndroidManifest.xml \
  -A web --java build/gen build/res.zip
find android/src build/gen -name '*.java' -print0 | xargs -0 javac -Xlint:-options --release 17 \
  -classpath "$PLATFORM" -d build/classes
find build/classes -name '*.class' -print0 | xargs -0 "$TOOLS/d8" --release --min-api 33 --lib "$PLATFORM" --output build
(cd build && zip -q base.apk classes.dex)
"$TOOLS/zipalign" -f 4 build/base.apk build/expenses.apk

# Updates must be signed with the same key, so keep this file.
if [ ! -f "$KEY" ]; then
  keytool -genkeypair -keystore "$KEY" -storepass android -keypass android -alias androiddebugkey \
    -keyalg RSA -keysize 2048 -validity 10000 -dname "CN=Android Debug,O=Android,C=US"
  chmod 600 "$KEY"
fi
"$TOOLS/apksigner" sign --ks "$KEY" --ks-pass pass:android --ks-key-alias androiddebugkey build/expenses.apk
"$TOOLS/apksigner" verify build/expenses.apk
echo "Built build/expenses.apk"
