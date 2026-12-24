package org.novahub.app;

import android.content.Context;
import android.content.SharedPreferences;
import android.os.Bundle;
import android.widget.RemoteViews;

/** Habits done today with a progress bar and the first few habit names. */
public class HabitsWidgetProvider extends NovaBaseWidgetProvider {

    @Override
    RemoteViews buildViews(Context context, SharedPreferences prefs, Bundle options) {
        RemoteViews views = new RemoteViews(context.getPackageName(), R.layout.nova_widget_habits);
        views.setOnClickPendingIntent(R.id.widget_root, openTab(context, "tasks", 4));

        if (!prefs.contains("habitsTotal")) {
            setText(views, R.id.habits_count, context.getString(R.string.widget_open_to_sync), 14, MUTED);
            views.setProgressBar(R.id.habits_bar, 1, 0, false);
            views.setTextViewText(R.id.habits_items, "");
            return views;
        }

        int done = prefs.getInt("habitsDone", 0);
        int total = prefs.getInt("habitsTotal", 0);
        if (total == 0) {
            setText(views, R.id.habits_count, context.getString(R.string.widget_habits_none), 14, MUTED);
            views.setProgressBar(R.id.habits_bar, 1, 0, false);
        } else {
            setText(views, R.id.habits_count, done + "/" + total, 24, done >= total ? GREEN : NAVY);
            views.setProgressBar(R.id.habits_bar, total, Math.min(done, total), false);
        }
        views.setTextViewText(R.id.habits_items, String.join(" \u00B7 ", lines(prefs.getString("habitsItems", null))));
        return views;
    }
}
