package com.flyxj.orders;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.job.JobInfo;
import android.app.job.JobParameters;
import android.app.job.JobScheduler;
import android.app.job.JobService;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.PackageManager;
import android.os.Build;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.BufferedReader;
import java.io.InputStreamReader;
import java.net.HttpURLConnection;
import java.net.URL;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/** Best-effort periodic check for official signed FlyXJ APK releases.
 * No microphone, camera, private order data or account credentials are accessed.
 * Android may defer periodic jobs to save battery: this is not instant push.
 */
public final class ApkUpdatePollJob extends JobService {
    private static final int JOB_ID = 32021;
    private static final String API =
        "https://api.github.com/repos/jamshedrajputt-debug/pro-chatting/releases?per_page=35";
    private static final String PREFIX =
        "https://github.com/jamshedrajputt-debug/pro-chatting/releases/download/";
    private static final String CHANNEL = "flyxj_apk_updates_v21";
    private static final String PREFS = "flyxj-apk-update-notices";
    private volatile boolean stopped;

    static void schedule(Context context) {
        JobScheduler scheduler=(JobScheduler)context.getSystemService(Context.JOB_SCHEDULER_SERVICE);
        if(scheduler==null)return;
        JobInfo job=new JobInfo.Builder(JOB_ID,new ComponentName(context,ApkUpdatePollJob.class))
            .setRequiredNetworkType(JobInfo.NETWORK_TYPE_ANY)
            .setPeriodic(15L*60L*1000L)
            .setPersisted(true)
            .build();
        scheduler.schedule(job);
    }

    static void notifyIfNewer(Context context,int version) {
        if(Build.VERSION.SDK_INT>=33 &&
            context.checkSelfPermission("android.permission.POST_NOTIFICATIONS")!=PackageManager.PERMISSION_GRANTED)return;
        SharedPreferences prefs=context.getSharedPreferences(PREFS,Context.MODE_PRIVATE);
        if(version<=prefs.getInt("last-notified-version",0))return;
        NotificationManager manager=(NotificationManager)context.getSystemService(Context.NOTIFICATION_SERVICE);
        if(manager==null)return;
        if(Build.VERSION.SDK_INT>=26){
            NotificationChannel channel=new NotificationChannel(CHANNEL,
                "FlyXJ APK updates",NotificationManager.IMPORTANCE_DEFAULT);
            channel.setDescription("Verified official Android app updates");
            manager.createNotificationChannel(channel);
        }
        Intent intent=new Intent(context,MainActivity.class);
        intent.putExtra("FLYXJ_OPEN_APK_UPDATE",true);
        intent.addFlags(Intent.FLAG_ACTIVITY_CLEAR_TOP|Intent.FLAG_ACTIVITY_SINGLE_TOP);
        PendingIntent open=PendingIntent.getActivity(context,version,intent,
            PendingIntent.FLAG_UPDATE_CURRENT|PendingIntent.FLAG_IMMUTABLE);
        Notification.Builder builder=Build.VERSION.SDK_INT>=26?
            new Notification.Builder(context,CHANNEL):new Notification.Builder(context);
        builder.setSmallIcon(android.R.drawable.stat_sys_download_done)
            .setContentTitle("FlyXJ Android update v"+version)
            .setContentText("New signed APK ready. Tap to download the update.")
            .setContentIntent(open).setAutoCancel(true);
        manager.notify(202600+version,builder.build());
        prefs.edit().putInt("last-notified-version",version).apply();
    }

    @Override public boolean onStartJob(JobParameters params) {
        stopped=false;
        new Thread(()->{
            HttpURLConnection connection=null;
            try{
                connection=(HttpURLConnection)new URL(API).openConnection();
                connection.setConnectTimeout(9000);
                connection.setReadTimeout(9000);
                connection.setRequestProperty("Accept","application/vnd.github+json");
                connection.setRequestProperty("User-Agent","FlyXJ-Android-APK-Update-Job");
                if(connection.getResponseCode()!=200)return;
                StringBuilder data=new StringBuilder();
                try(BufferedReader reader=new BufferedReader(
                    new InputStreamReader(connection.getInputStream(),"UTF-8"))){
                    String line;
                    while((line=reader.readLine())!=null){
                        data.append(line);
                        if(data.length()>500000)return;
                    }
                }
                JSONArray releases=new JSONArray(data.toString());
                int installed=getPackageManager().getPackageInfo(getPackageName(),0).versionCode;
                int best=installed;
                for(int i=0;i<releases.length();i++){
                    JSONObject release=releases.optJSONObject(i);
                    if(release==null||release.optBoolean("draft")||release.optBoolean("prerelease"))continue;
                    String tag=release.optString("tag_name","");
                    Matcher matcher=Pattern.compile("^flyxj-android-v([1-9][0-9]*)$").matcher(tag);
                    if(!matcher.matches())continue;
                    int version;
                    try{version=Integer.parseInt(matcher.group(1));}
                    catch(NumberFormatException error){continue;}
                    if(version<=best)continue;
                    JSONArray assets=release.optJSONArray("assets");
                    if(assets==null)continue;
                    for(int j=0;j<assets.length();j++){
                        JSONObject asset=assets.optJSONObject(j);
                        if(asset==null||!"signed-app.apk".equals(asset.optString("name")))continue;
                        if(!PREFIX.concat(tag).concat("/signed-app.apk").equals(
                             asset.optString("browser_download_url","")))continue;
                        if(asset.optLong("size")<=10000||asset.optLong("size")>=150L*1024*1024)continue;
                        best=version;
                    }
                }
                if(!stopped&&best>installed)notifyIfNewer(this,best);
            }catch(Exception ignored){
                // Offline devices retry on a later Android-scheduled run.
            }finally{
                if(connection!=null)connection.disconnect();
                jobFinished(params,false);
            }
        },"FLYXJ-apk-release-check").start();
        return true;
    }
    @Override public boolean onStopJob(JobParameters params){stopped=true;return true;}
}
