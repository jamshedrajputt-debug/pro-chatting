package com.flyxj.orders;

import android.app.Activity;
import android.app.AlertDialog;
import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.DownloadManager;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.IntentFilter;
import android.content.ActivityNotFoundException;
import android.net.Uri;
import android.os.Build;
import android.os.Environment;
import android.os.Handler;
import android.os.Looper;
import android.os.SystemClock;
import android.content.pm.PackageManager;
import android.provider.Settings;
import android.widget.Toast;

import org.json.JSONArray;
import org.json.JSONObject;
import java.io.BufferedReader;
import java.io.InputStreamReader;
import java.net.HttpURLConnection;
import java.net.URL;
import java.util.ArrayList;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/** Checks the FlyXJ GitHub release on every app launch and offers native APK installation.
 * Android always asks the user to approve installing a new APK.
 */
public final class UpdateManager {
    private static final String API =
        "https://api.github.com/repos/jamshedrajputt-debug/pro-chatting/releases?per_page=35";
    private final Activity activity;
    private final Handler ui = new Handler(Looper.getMainLooper());
    private long downloadId = -1L;
    private BroadcastReceiver receiver;
    private Uri pendingInstallUri;
    private volatile boolean checking=false;
    private long lastChecked=0;
    private int promptedVersion=0;
    private static final String CHANNEL="flyxj_apk_updates_v20";
    public void onResume(){
        if(pendingInstallUri!=null && (Build.VERSION.SDK_INT<26 || activity.getPackageManager().canRequestPackageInstalls())){
            Uri ready=pendingInstallUri;pendingInstallUri=null;
            install(ready);
        }
    }

    public UpdateManager(Activity activity) { this.activity = activity; }

    /** Poll only on foreground opens. A signed release must exist before we notify. */
    public void check() {
        if(checking || SystemClock.elapsedRealtime()-lastChecked<20000)return;
        checking=true;
        lastChecked=SystemClock.elapsedRealtime();
        new Thread(() -> {
            HttpURLConnection conn=null;
            try {
                conn=(HttpURLConnection)new URL(API).openConnection();
                conn.setConnectTimeout(9000);
                conn.setReadTimeout(9000);
                conn.setRequestProperty("Accept","application/vnd.github+json");
                conn.setRequestProperty("User-Agent","FlyXJ-Android-Official-Updater");
                if(conn.getResponseCode()!=200)return;
                StringBuilder body=new StringBuilder();
                try(BufferedReader reader=new BufferedReader(
                        new InputStreamReader(conn.getInputStream(),"UTF-8"))) {
                    String line;
                    while((line=reader.readLine())!=null&&body.length()<500000)
                        body.append(line);
                }
                JSONArray releases=new JSONArray(body.toString());
                int current=activity.getPackageManager()
                    .getPackageInfo(activity.getPackageName(),0).versionCode;
                int best=current;
                String url=null,notes="";
                // GitHub does not guarantee the releases/latest label picks the highest APK version.
                for(int i=0;i<releases.length();i++){
                    JSONObject release=releases.optJSONObject(i);
                    if(release==null||release.optBoolean("draft")||release.optBoolean("prerelease"))continue;
                    String tag=release.optString("tag_name","");
                    Matcher m=Pattern.compile("^flyxj-android-v([1-9][0-9]*)$").matcher(tag);
                    if(!m.matches())continue;
                    int version;
                    try{version=Integer.parseInt(m.group(1));}catch(NumberFormatException ignored){continue;}
                    if(version<=best)continue;
                    JSONArray assets=release.optJSONArray("assets");
                    if(assets==null)continue;
                    for(int j=0;j<assets.length();j++){
                        JSONObject asset=assets.optJSONObject(j);
                        if(asset==null||!"signed-app.apk".equals(asset.optString("name")))continue;
                        String valid="https://github.com/jamshedrajputt-debug/pro-chatting/releases/download/"
                            +tag+"/signed-app.apk";
                        if(valid.equals(asset.optString("browser_download_url"))
                           &&asset.optLong("size")>10000&&asset.optLong("size")<150L*1024*1024){
                            best=version;url=valid;notes=release.optString("body","");
                        }
                    }
                }
                if(url==null)return;
                final int version=best;
                final String apkUrl=url;
                final String displayNotes=notes.length()>260?notes.substring(0,260):notes;
                ui.post(()->{
                    if(activity.isFinishing()||activity.isDestroyed()||version<=promptedVersion)return;
                    promptedVersion=version;
                    postUpdateNotification(version);
                    new AlertDialog.Builder(activity)
                        .setTitle("FlyXJ update available · v"+version)
                        .setMessage("A new official signed Android APK is available.\n\n"
                            +(displayNotes.isEmpty()?"":displayNotes+"\n\n")
                            +"Tap Download APK to update. Android will ask you to approve installation. Keep your existing app installed.")
                        .setPositiveButton("Download APK",(d,w)->startDownload(apkUrl,version))
                        .setNegativeButton("Later",null)
                        .show();
                });
            }catch(Exception ignored){
                // Network problems never block orders or require unnecessary APK downloads.
            }finally{
                if(conn!=null)conn.disconnect();
                checking=false;
            }
        }).start();
    }

    private void postUpdateNotification(int version){
        if(Build.VERSION.SDK_INT>=33
            &&activity.checkSelfPermission("android.permission.POST_NOTIFICATIONS")
                !=PackageManager.PERMISSION_GRANTED)return;
        NotificationManager manager=(NotificationManager)activity.getSystemService(Context.NOTIFICATION_SERVICE);
        if(manager==null)return;
        if(Build.VERSION.SDK_INT>=26){
            NotificationChannel channel=new NotificationChannel(CHANNEL,
                "FlyXJ app updates",NotificationManager.IMPORTANCE_DEFAULT);
            channel.setDescription("Official FlyXJ Android APK updates and downloads");
            manager.createNotificationChannel(channel);
        }
        Intent open=new Intent(activity,MainActivity.class);
        open.addFlags(Intent.FLAG_ACTIVITY_CLEAR_TOP|Intent.FLAG_ACTIVITY_SINGLE_TOP);
        PendingIntent pending=PendingIntent.getActivity(activity,version,open,
            PendingIntent.FLAG_UPDATE_CURRENT|PendingIntent.FLAG_IMMUTABLE);
        Notification.Builder notification=Build.VERSION.SDK_INT>=26?
            new Notification.Builder(activity,CHANNEL):new Notification.Builder(activity);
        notification.setSmallIcon(android.R.drawable.stat_sys_download_done)
            .setContentTitle("FlyXJ v"+version+" update available")
            .setContentText("Open FlyXJ to download and install the signed APK.")
            .setContentIntent(pending).setAutoCancel(true);
        manager.notify(202600+version,notification.build());
    }
    private void startDownload(String url,int version) {
        try {
            DownloadManager manager=(DownloadManager)activity.getSystemService(Context.DOWNLOAD_SERVICE);
            if(manager==null)throw new IllegalStateException("Android Download Manager unavailable");
            String filename="FLYXJ-Order-Manager-v"+version+".apk";
            DownloadManager.Request request = new DownloadManager.Request(Uri.parse(url));
            request.setTitle(filename);
            request.setDescription("FlyXJ app update");
            request.setMimeType("application/vnd.android.package-archive");
            request.setNotificationVisibility(DownloadManager.Request.VISIBILITY_VISIBLE_NOTIFY_COMPLETED);
            request.setDestinationInExternalPublicDir(Environment.DIRECTORY_DOWNLOADS,filename);
            downloadId=manager.enqueue(request);
            Toast.makeText(activity,"Downloading FlyXJ update…",Toast.LENGTH_LONG).show();
            receiver=new BroadcastReceiver(){
                @Override public void onReceive(Context context, Intent intent) {
                    if(!DownloadManager.ACTION_DOWNLOAD_COMPLETE.equals(intent.getAction()))return;
                    if(intent.getLongExtra(DownloadManager.EXTRA_DOWNLOAD_ID,-1)!=downloadId)return;
                    try { activity.unregisterReceiver(this); }catch(Exception ignored){}
                    receiver=null;
                    DownloadManager.Query query = new DownloadManager.Query().setFilterById(downloadId);
                    try(android.database.Cursor c=manager.query(query)) {
                        if(c!=null&&c.moveToFirst()) {
                            int status=c.getInt(c.getColumnIndexOrThrow(DownloadManager.COLUMN_STATUS));
                            if(status==DownloadManager.STATUS_SUCCESSFUL) install(manager.getUriForDownloadedFile(downloadId));
                            else Toast.makeText(activity,"Update download failed. Try again.",Toast.LENGTH_LONG).show();
                        }
                    }
                }
            };
            IntentFilter filter=new IntentFilter(DownloadManager.ACTION_DOWNLOAD_COMPLETE);
            if(Build.VERSION.SDK_INT>=33)
                activity.registerReceiver(receiver,filter,Context.RECEIVER_EXPORTED);
            else activity.registerReceiver(receiver,filter);
        }catch(Exception ex){
            Toast.makeText(activity,"Update error: "+ex.getMessage(),Toast.LENGTH_LONG).show();
        }
    }
    private void install(Uri apkUri){
        if(apkUri==null){Toast.makeText(activity,"Update file not found",Toast.LENGTH_LONG).show();return;}
        if(Build.VERSION.SDK_INT>=26 && !activity.getPackageManager().canRequestPackageInstalls()){
            pendingInstallUri=apkUri;
            new AlertDialog.Builder(activity)
              .setTitle("Allow FLYXJ app updates")
              .setMessage("Android requires you to allow installing updates from this app once. Enable it and return to FlyXJ to continue installing the downloaded update.")
              .setPositiveButton("Open Settings",(d,w)->{
                  Intent settings=new Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES,
                      Uri.parse("package:"+activity.getPackageName()));
                  activity.startActivity(settings);
              }).setNegativeButton("Later",null).show();
            return;
        }
        try{
            Intent intent=new Intent(Intent.ACTION_VIEW);
            intent.setDataAndType(apkUri,"application/vnd.android.package-archive");
            intent.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION|Intent.FLAG_ACTIVITY_NEW_TASK);
            activity.startActivity(intent);
        }catch(ActivityNotFoundException ex){
            Toast.makeText(activity,"Open Downloads to install FlyXJ update.",Toast.LENGTH_LONG).show();
        }
    }
}
