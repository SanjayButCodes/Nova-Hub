package org.novahub.app;

import android.content.Context;
import android.content.SharedPreferences;
import android.os.Bundle;
import android.text.format.DateUtils;
import android.widget.RemoteViews;

/** Whether the Nova desk device is online, its Wi-Fi and when the server last heard from it. */
public class NovaStatusWidgetProvider extends NovaBaseWidgetProvider {

    /** A report older than this no longer counts as online when the widget is redrawn without the app. */
    private static final long STALE_MS = 15 * 60 * 1000L;

    @Override
    RemoteViews buildViews(Context context, SharedPreferences prefs, Bundle options) {
        RemoteViews views = new RemoteViews(context.getPackageName(), R.layout.nova_widget_status);
        views.setOnClickPendingIntent(R.id.widget_root, openTab(context, "device", 5));

        if (!prefs.contains("novaOnline")) {
            views.setImageViewResource(R.id.nova_dot, R.drawable.nova_dot_off);
            setText(views, R.id.nova_state, context.getString(R.string.widget_open_to_sync), 14, MUTED);
            views.setTextViewText(R.id.nova_wifi, "");
            views.setTextViewText(R.id.nova_seen, "");
            return views;
        }

        long lastSeen = prefs.getLong("novaLastSeen", 0);
        boolean online = prefs.getBoolean("novaOnline", false)
            && (lastSeen == 0 || System.currentTimeMillis() - lastSeen < STALE_MS);

        views.setImageViewResource(R.id.nova_dot, online ? R.drawable.nova_dot_on : R.drawable.nova_dot_off);
        setText(views, R.id.nova_state, context.getString(online ? R.string.widget_nova_online : R.string.widget_nova_offline), 22, online ? GREEN : NAVY);

        String wifi = prefs.getString("novaWifi", null);
        views.setTextViewText(R.id.nova_wifi, wifi == null ? context.getString(R.string.widget_nova_no_wifi) : context.getString(R.string.widget_nova_wifi, wifi));

        if (lastSeen > 0) {
            int flags = DateUtils.FORMAT_SHOW_TIME | (DateUtils.isToday(lastSeen) ? 0 : DateUtils.FORMAT_SHOW_DATE | DateUtils.FORMAT_ABBREV_MONTH);
            views.setTextViewText(R.id.nova_seen, context.getString(R.string.widget_nova_seen, DateUtils.formatDateTime(context, lastSeen, flags)));
        } else {
            views.setTextViewText(R.id.nova_seen, context.getString(R.string.widget_nova_never_seen));
        }
        return views;
    }
}
