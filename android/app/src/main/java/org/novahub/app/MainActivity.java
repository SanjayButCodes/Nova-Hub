package org.novahub.app;

import android.graphics.Color;
import android.os.Bundle;
import android.view.View;
import android.webkit.WebView;
import androidx.activity.EdgeToEdge;
import androidx.activity.SystemBarStyle;
import androidx.appcompat.app.AppCompatDelegate;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        // The UI is white-only, so keep the system bars on the light (dark-icon) style.
        AppCompatDelegate.setDefaultNightMode(AppCompatDelegate.MODE_NIGHT_NO);
        registerPlugin(NovaWidgetPlugin.class);
        registerPlugin(NovaShellPlugin.class);
        super.onCreate(savedInstanceState);
        EdgeToEdge.enable(
            this,
            SystemBarStyle.light(Color.TRANSPARENT, Color.TRANSPARENT),
            SystemBarStyle.light(Color.TRANSPARENT, Color.TRANSPARENT)
        );

        WebView webView = getBridge().getWebView();
        // No stretch/glow at the scroll ends, no system font scaling inside the page, no dark flash before the first paint.
        webView.setOverScrollMode(View.OVER_SCROLL_NEVER);
        webView.getSettings().setTextZoom(100);
        webView.setBackgroundColor(Color.WHITE);
    }
}
