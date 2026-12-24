package org.novahub.app;

import android.content.Context;
import android.content.SharedPreferences;
import android.os.Bundle;
import android.widget.RemoteViews;

/** Next alarm and next meeting. */
public class NovaWidgetProvider extends NovaBaseWidgetProvider {

    @Override
    RemoteViews buildViews(Context context, SharedPreferences prefs, Bundle options) {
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

        views.setOnClickPendingIntent(R.id.widget_root, openTab(context, "overview", 1));
        return views;
    }
}
