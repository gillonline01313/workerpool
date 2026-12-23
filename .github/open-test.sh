mkdir -p /tmp/films; A=ca.workerpool.admin; L=$A/com.google.androidbrowserhelper.trusted.LauncherActivity
adb shell dumpsys package com.android.chrome | grep -m1 versionName | tee /tmp/films/info.txt
adb shell "echo '_ --disable-fre --no-default-browser-check --no-first-run --disable-digital-asset-link-verification-for-url=https://workerpool.ca' > /data/local/tmp/chrome-command-line"
adb shell am set-debug-app --persistent com.android.chrome
adb shell settings put global window_animation_scale 1; adb shell settings put global transition_animation_scale 1; adb shell settings put global animator_duration_scale 1
for v in old new; do
  adb install -r /tmp/$v.apk; adb shell pm grant $A android.permission.POST_NOTIFICATIONS
  adb shell am start -W -n $L -a android.intent.action.MAIN -c android.intent.category.LAUNCHER; sleep 25; adb exec-out screencap -p > /tmp/films/$v-first.png
  for i in 1 2; do
    adb shell input keyevent HOME; sleep 2; adb shell am force-stop $A; adb shell am stack list | grep -i "workerpool\|taskId" | head -5
    adb shell "for t in \$(am stack list | grep -i workerpool | sed -n 's/.*taskId=\([0-9]*\).*/\1/p'); do am stack remove \$t; done"; sleep 2
    adb shell screenrecord --time-limit 30 --bit-rate 12000000 /sdcard/$v$i.mp4 & sleep 6
    adb shell am start -n $L -a android.intent.action.MAIN -c android.intent.category.LAUNCHER -f 0x10200000; sleep 14; adb shell dumpsys activity activities | grep -E "Hist +#|topResumed" | head -8 >> /tmp/films/info.txt; echo "-- $v$i" >> /tmp/films/info.txt
    wait; adb pull /sdcard/$v$i.mp4 /tmp/films/; done
  adb shell input keyevent BACK; sleep 2; echo "after back $v:" >> /tmp/films/info.txt; adb shell dumpsys activity activities | grep topResumed >> /tmp/films/info.txt
  adb uninstall $A
done
adb logcat -d -b crash | tail -40 > /tmp/films/crash.txt; true
