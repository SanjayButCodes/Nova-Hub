package org.novahub.app;

import android.app.AlarmManager;
import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.os.Bundle;
import android.os.SystemClock;
import android.view.View;
import android.widget.RemoteViews;
import java.util.Locale;

/** Focus timer: a self-ticking countdown Chronometer while running, static minutes while paused or idle. */
public class FocusWidgetProvider extends NovaBaseWidgetProvider {

    @Override
    RemoteViews buildViews(Context context, SharedPreferences prefs, Bundle options) {
        RemoteViews views = new RemoteViews(context.getPackageName(), R.layout.nova_widget_focus);
        views.setOnClickPendingIntent(R.id.widget_root, openTab(context, "essentials", 2));

        String phase = prefs.getString("focusPhase", null);
        boolean isBreak = "break".equals(phase);
        views.setTextViewText(R.id.focus_phase, context.getString(isBreak ? R.string.widget_focus_break : R.string.widget_focus_focus));

        boolean running = prefs.getBoolean("focusRunning", false);
        long endsAt = prefs.getLong("focusEndsAt", 0);
        int remaining = prefs.getInt("focusRemaining", 25 * 60);
        long now = System.currentTimeMillis();

        if (phase == null) {
            showStatic(views, "--:--");
            setText(views, R.id.focus_state, context.getString(R.string.widget_open_to_sync), 12, MUTED);
            scheduleEndRefresh(context, 0);
        } else if (running && endsAt > now) {
            long base = SystemClock.elapsedRealtime() + (endsAt - now);
            views.setViewVisibility(R.id.focus_timer, View.VISIBLE);
            views.setViewVisibility(R.id.focus_static, View.GONE);
            views.setChronometerCountDown(R.id.focus_timer, true);
            views.setChronometer(R.id.focus_timer, base, null, true);
            setText(views, R.id.focus_state, context.getString(R.string.widget_focus_running), 12, GREEN);
            scheduleEndRefresh(context, endsAt);
        } else {
            boolean over = running;
            showStatic(views, over ? "0:00" : formatClock(remaining));
            setText(views, R.id.focus_state, context.getString(over ? R.string.widget_focus_over : R.string.widget_focus_idle), 12, MUTED);
            scheduleEndRefresh(context, 0);
        }
        return views;
    }

    private static void showStatic(RemoteViews views, String text) {
        views.setChronometer(R.id.focus_timer, SystemClock.elapsedRealtime(), null, false);
        views.setViewVisibility(R.id.focus_timer, View.GONE);
        views.setViewVisibility(R.id.focus_static, View.VISIBLE);
        views.setTextViewText(R.id.focus_static, text);
    }

    private static String formatClock(int seconds) {
        int s = Math.max(0, seconds);
        return String.format(Locale.US, "%d:%02d", s / 60, s % 60);
    }

    /** One inexact alarm redraws the widget just after the countdown ends, so it does not count past zero. */
    private static void scheduleEndRefresh(Context context, long endsAt) {
        AlarmManager alarms = (AlarmManager) context.getSystemService(Context.ALARM_SERVICE);
        if (alarms == null) return;
        Intent intent = new Intent(context, FocusWidgetProvider.class).setAction(ACTION_REFRESH);
        PendingIntent pending = PendingIntent.getBroadcast(context, 0, intent, PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT);
        if (endsAt > System.currentTimeMillis()) {
            alarms.setAndAllowWhileIdle(AlarmManager.RTC, endsAt + 500, pending);
        } else {
            alarms.cancel(pending);
        }
    }

    @Override
    public void onDisabled(Context context) {
        scheduleEndRefresh(context, 0);
    }
}
