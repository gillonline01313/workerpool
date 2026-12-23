package ca.workerpool.admin;

import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import com.google.androidbrowserhelper.trusted.LauncherActivity;

/**
 * The launch screen. The library closes it the moment Chrome starts, while Chrome's window is still fading in, so the
 * phone's home screen showed through. It now stays behind Chrome until the console is on screen.
 */
public class AdminLauncher extends LauncherActivity {
    private static final long STAY_MS = 1500;
    private boolean ready, back, waiting;

    @Override
    protected void onCreate(Bundle state) {
        super.onCreate(state);
        ready = !isFinishing();
    }

    @Override
    protected void onRestart() {
        back = true;   // the console was closed: close this at once
        super.onRestart();
    }

    @Override
    public void finish() {
        if (!ready || back) { super.finish(); return; }
        if (waiting) return;
        waiting = true;
        new Handler(Looper.getMainLooper()).postDelayed(() -> { if (!isFinishing()) AdminLauncher.super.finish(); }, STAY_MS);
    }
}
