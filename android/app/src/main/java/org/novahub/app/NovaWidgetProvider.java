package org.novahub.app;

import android.app.PendingIntent;
import android.appwidget.AppWidgetManager;
import android.appwidget.AppWidgetProvider;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.graphics.Color;
import android.util.TypedValue;
import android.widget.RemoteViews;

public class NovaWidgetProvider extends AppWidgetProvider {

    private static final int NAVY = Color.parseColor("#0F172A");
    private static final int MUTED = Color.parseColor("#64748B");

    @Override
    public void onUpdate(Context context, AppWidgetManager manager, int[] appWidgetIds) {
        for (int id : appWidgetIds) {
            manager.updateAppWidget(id, buildViews(context));
        }
    }

    /** Redraws every placed instance from the stored snapshot. */
    static void refreshAll(Context context) {
        AppWidgetManager manager = AppWidgetManager.getInstance(context);
        int[] ids = manager.getAppWidgetIds(new ComponentName(context, NovaWidgetProvider.class));
        if (ids.length == 0) return;
        RemoteViews views = buildViews(context);
        for (int id : ids) {
            manager.updateAppWidget(id, views);
        }
    }

    private static RemoteViews buildViews(Context context) {
        SharedPreferences prefs = context.getSharedPreferences(NovaWidgetPlugin.PREFS, Context.MODE_PRIVATE);
        RemoteViews views = new RemoteViews(context.getPackageName(), R.layout.nova_widget);

        String alarmTime = prefs.getString("alarmTime", null);
        if (alarmTime == null) {
            setText(views, R.id.widget_alarm_time, context.getString(R.string.widget_no_alarm), 15, MUTED);
            views.setTextViewText(R.id.widget_alarm_label, "");
        } else {
            setText(views, R.id.widget_alarm_time, alarmTime, 24, NAVY);
            views.setTextViewText(R.id.widget_alarm_label, orEmpty(prefs.getString("alarmLabel", null)));
        }

        String eventTime = prefs.getString("eventTime", null);
        if (eventTime == null) {
            setText(views, R.id.widget_event_time, context.getString(R.string.widget_no_meeting), 13, MUTED);
            views.setTextViewText(R.id.widget_event_title, "");
        } else {
            setText(views, R.id.widget_event_time, eventTime, 16, NAVY);
            views.setTextViewText(R.id.widget_event_title, orEmpty(prefs.getString("eventTitle", null)));
        }

        Intent launch = new Intent(context, MainActivity.class);
        launch.setFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_CLEAR_TOP);
        PendingIntent pending = PendingIntent.getActivity(context, 0, launch, PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT);
        views.setOnClickPendingIntent(R.id.widget_root, pending);
        return views;
    }

    private static void setText(RemoteViews views, int id, String text, float sp, int color) {
        views.setTextViewText(id, text);
        views.setTextViewTextSize(id, TypedValue.COMPLEX_UNIT_SP, sp);
        views.setTextColor(id, color);
    }

    private static String orEmpty(String s) {
        return s == null ? "" : s;
    }
}
