package org.novahub.app;

import android.content.res.Configuration;
import android.graphics.Color;
import android.view.View;
import android.view.Window;
import androidx.core.view.WindowCompat;
import androidx.core.view.WindowInsetsControllerCompat;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

/**
 * Colours the strips behind the system bars. The window is padded by the bars (Capacitor SystemBars,
 * insetsHandling "native"), so what shows there is the decor view background.
 */
@CapacitorPlugin(name = "NovaShell")
public class NovaShellPlugin extends Plugin {

    private Integer color = null;
    private boolean darkIcons = true;

    /** setBars({ color: "#RRGGBB", darkIcons: boolean }) */
    @PluginMethod
    public void setBars(PluginCall call) {
        String hex = call.getString("color", "#FFFFFF");
        try {
            color = Color.parseColor(hex);
        } catch (IllegalArgumentException e) {
            call.reject("Bad colour");
            return;
        }
        darkIcons = call.getBoolean("darkIcons", true);
        getBridge().executeOnMainThread(() -> {
            apply();
            call.resolve(new JSObject());
        });
    }

    private void apply() {
        if (color == null || getActivity() == null) return;
        Window window = getActivity().getWindow();
        View decor = window.getDecorView();
        decor.setBackgroundColor(color);
        WindowInsetsControllerCompat controller = WindowCompat.getInsetsController(window, decor);
        controller.setAppearanceLightStatusBars(darkIcons);
        controller.setAppearanceLightNavigationBars(darkIcons);
    }

    /** SystemBars resets the decor background on a configuration change; set ours again afterwards. */
    @Override
    protected void handleOnConfigurationChanged(Configuration newConfig) {
        super.handleOnConfigurationChanged(newConfig);
        if (getActivity() != null) {
            getActivity().getWindow().getDecorView().postDelayed(this::apply, 150);
        }
    }
}
