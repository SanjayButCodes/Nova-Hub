package org.novahub.app;

import android.content.Context;
import android.content.SharedPreferences;
import android.os.Bundle;
import android.view.View;
import android.widget.RemoteViews;

/** Open task count and the next three titles. */
public class TasksWidgetProvider extends NovaBaseWidgetProvider {

    private static final int[] ROWS = {R.id.tasks_item_1, R.id.tasks_item_2, R.id.tasks_item_3};

    @Override
    RemoteViews buildViews(Context context, SharedPreferences prefs, Bundle options) {
        RemoteViews views = new RemoteViews(context.getPackageName(), R.layout.nova_widget_tasks);
        views.setOnClickPendingIntent(R.id.widget_root, openTab(context, "tasks", 3));

        String[] items = lines(prefs.getString("tasksItems", null));
        int rows = visibleRows(options, ROWS.length);

        if (!prefs.contains("tasksOpen")) {
            setText(views, R.id.tasks_count, context.getString(R.string.widget_open_to_sync), 14, MUTED);
            items = new String[0];
        } else {
            int open = prefs.getInt("tasksOpen", 0);
            if (open == 0) {
                setText(views, R.id.tasks_count, context.getString(R.string.widget_tasks_none), 20, GREEN);
            } else {
                setText(views, R.id.tasks_count, context.getResources().getQuantityString(R.plurals.widget_tasks_open, open, open), 20, NAVY);
            }
        }

        for (int i = 0; i < ROWS.length; i++) {
            if (i < items.length && i < rows) {
                views.setViewVisibility(ROWS[i], View.VISIBLE);
                views.setTextViewText(ROWS[i], "\u2022 " + items[i]);
            } else {
                views.setViewVisibility(ROWS[i], View.GONE);
            }
        }
        return views;
    }
}
