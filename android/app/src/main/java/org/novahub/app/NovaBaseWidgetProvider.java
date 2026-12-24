package org.novahub.app;

import android.app.PendingIntent;
import android.appwidget.AppWidgetManager;
import android.appwidget.AppWidgetProvider;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.graphics.Color;
import android.net.Uri;
import android.os.Bundle;
import android.util.TypedValue;
import android.widget.RemoteViews;

/** Shared plumbing for the five home-screen widgets: redraw from the "nova_widget" snapshot and open the app on a tab. */
abstract class NovaBaseWidgetProvider extends AppWidgetProvider {

    /** Explicit broadcast used by the focus widget's end-of-timer alarm. */
    static final String ACTION_REFRESH = "org.novahub.app.WIDGET_REFRESH";

    static final int NAVY = Color.parseColor("#0F172A");
    static final int MUTED = Color.parseColor("#64748B");
    static final int GREEN = Color.parseColor("#16A34A");

    abstract RemoteViews buildViews(Context context, SharedPreferences prefs, Bundle options);

    @Override
    public void onUpdate(Context context, AppWidgetManager manager, int[] appWidgetIds) {
        for (int id : appWidgetIds) {
            update(context, manager, id);
        }
    }

    @Override
    public void onAppWidgetOptionsChanged(Context context, AppWidgetManager manager, int appWidgetId, Bundle newOptions) {
        update(context, manager, appWidgetId);
    }

    @Override
    public void onReceive(Context context, Intent intent) {
        if (intent != null && ACTION_REFRESH.equals(intent.getAction())) {
            refresh(context);
        } else {
            super.onReceive(context, intent);
        }
    }

    /** Redraws every placed instance of this widget from the stored snapshot. */
    final void refresh(Context context) {
        AppWidgetManager manager = AppWidgetManager.getInstance(context);
        for (int id : manager.getAppWidgetIds(new ComponentName(context, getClass()))) {
            update(context, manager, id);
        }
    }

    private void update(Context context, AppWidgetManager manager, int id) {
        SharedPreferences prefs = context.getSharedPreferences(NovaWidgetPlugin.PREFS, Context.MODE_PRIVATE);
        manager.updateAppWidget(id, buildViews(context, prefs, manager.getAppWidgetOptions(id)));
    }

    static void refreshAll(Context context) {
        new NovaWidgetProvider().refresh(context);
        new FocusWidgetProvider().refresh(context);
        new TasksWidgetProvider().refresh(context);
        new HabitsWidgetProvider().refresh(context);
        new NovaStatusWidgetProvider().refresh(context);
    }

    /** Opens the app on `tab` through novahub://open/<tab>, which MainActivity hands to the web app. */
    static PendingIntent openTab(Context context, String tab, int requestCode) {
        Intent launch = new Intent(Intent.ACTION_VIEW, Uri.parse("novahub://open/" + tab), context, MainActivity.class);
        launch.setFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_CLEAR_TOP);
        return PendingIntent.getActivity(context, requestCode, launch, PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT);
    }

    static void setText(RemoteViews views, int id, String text, float sp, int color) {
        views.setTextViewText(id, text);
        views.setTextViewTextSize(id, TypedValue.COMPLEX_UNIT_SP, sp);
        views.setTextColor(id, color);
    }

    static String orEmpty(String s) {
        return s == null ? "" : s;
    }

    /** Splits the "\n"-joined list stored by the plugin. */
    static String[] lines(String stored) {
        return stored == null || stored.isEmpty() ? new String[0] : stored.split("\n");
    }

    /** How many list rows fit: about 20dp per row below the header and count. */
    static int visibleRows(Bundle options, int max) {
        int heightDp = options == null ? 0 : options.getInt(AppWidgetManager.OPTION_APPWIDGET_MIN_HEIGHT, 0);
        if (heightDp <= 0) return max;
        return Math.max(1, Math.min(max, (heightDp - 68) / 20));
    }
}
