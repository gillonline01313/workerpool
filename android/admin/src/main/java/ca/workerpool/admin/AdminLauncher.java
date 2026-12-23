package ca.workerpool.admin;

import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.view.View;
import android.window.SplashScreenView;
import com.google.androidbrowserhelper.trusted.LauncherActivity;

/**
 * The launch screen. The library closes it the moment Chrome starts, while Chrome's window is still fading in, so the
 * phone's home screen showed through. It now stays behind Chrome until the console covers it completely (onStop).
 */
public class AdminLauncher extends LauncherActivity {
    private static final long AT_MOST_MS = 10000;   // if Chrome never covers it
    /** Chrome centres the logo between the top and bottom bars, Android on the whole screen: same shift as in launch_icon.png. */
    private static final int SHIFT_DP = 20;
    private boolean ready, back, waiting, paused;

    @Override
    protected void onCreate(Bundle state) {
        super.onCreate(state);
        // Android fades its logo out over ours, which looked like a blink: just swap them
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) getSplashScreen().setOnExitAnimationListener(SplashScreenView::remove);
        ready = !isFinishing();
        View content = findViewById(android.R.id.content);
        if (content != null) content.setTranslationY(SHIFT_DP * getResources().getDisplayMetrics().density);
    }

    @Override
    protected void onRestart() {
        back = true;   // the console was closed: close this at once
        super.onRestart();
    }

    @Override
    protected void onResume() {
        super.onResume();
        if (waiting && paused) super.finish();
    }

    @Override
    protected void onPause() {
        super.onPause();
        paused = true;
    }

    @Override
    protected void onStop() {
        super.onStop();
        if (waiting) super.finish();
    }

    @Override
    public void finish() {
        if (!ready || back) { super.finish(); return; }
        if (waiting) return;
        waiting = true;
        new Handler(Looper.getMainLooper()).postDelayed(() -> { if (!isFinishing()) AdminLauncher.super.finish(); }, AT_MOST_MS);
    }
}
