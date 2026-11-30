package com.tempmail.app;

import android.app.Activity;
import android.app.Dialog;
import android.content.ClipData;
import android.content.ClipboardManager;
import android.content.Context;
import android.content.Intent;
import android.graphics.Color;
import android.graphics.Typeface;
import android.graphics.drawable.ColorDrawable;
import android.graphics.drawable.Drawable;
import android.graphics.drawable.GradientDrawable;
import android.net.Uri;
import android.os.Bundle;
import android.text.TextUtils;
import android.util.TypedValue;
import android.view.Gravity;
import android.view.View;
import android.view.ViewGroup;
import android.view.Window;
import android.widget.EditText;
import android.widget.ImageView;
import android.widget.LinearLayout;
import android.widget.ScrollView;
import android.widget.TextView;
import android.widget.Toast;

import org.json.JSONArray;
import org.json.JSONObject;

import java.util.ArrayList;
import java.util.Iterator;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.concurrent.Executors;
import java.util.concurrent.ScheduledExecutorService;

/**
 * 原生 Java 主界面 —— 1:1 复刻网页版 M3 UI。
 * 全部图标使用真实矢量图（VectorDrawable），不再使用 emoji 字符。
 * 所有弹层为自定义 M3 风格（圆角卡片 / 底部弹层 / 文字按钮）。
 */
public class MainActivity extends Activity {

    // ---- M3 默认色（与网页版一致，服务器可覆盖）----
    private int primary = Color.parseColor("#6750A4");
    private int onPrimary = Color.parseColor("#FFFFFF");
    private int primaryContainer = Color.parseColor("#EADDFF");
    private int onPrimaryContainer = Color.parseColor("#21005D");
    private int surface = Color.parseColor("#FFFBFE");
    private int onSurface = Color.parseColor("#1C1B1F");
    private int onSurfaceVariant = Color.parseColor("#49454F");
    private int outlineVariant = Color.parseColor("#CAC4D0");
    private int surfaceLow = Color.parseColor("#F7F2FA");
    private int secondaryContainer = Color.parseColor("#E8DEF8");
    private int onSecondaryContainer = Color.parseColor("#1D192B");

    private boolean dark = false;

    private Store store;
    private JSONObject cfg = new JSONObject();
    private JSONArray lines = new JSONArray();

    // 视图引用
    private TextView tvBadge, tvAddress, tvMailCount, tvAuthLabel;
    private ImageView ivTheme;
    private LinearLayout mailList;
    private View refreshBtn;
    private TextView btnCopy, btnSwitch;

    private ScheduledExecutorService poller;
    private volatile boolean polling = false;

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        store = new Store(this);
        store.migrateThemeOnce();
        dark = "dark".equals(store.theme());
        cfg = store.config();
        applyThemeFromConfig(cfg);

        buildUI();
        restoreMailbox();
        loadRemoteConfig();
        loadLines();
        startPolling();

        if (store.alias().isEmpty()) {
            tvAddress.setText("正在获取邮箱…");
            generateMailbox();
        } else {
            refreshInbox(false);
        }
        checkAnnouncementsAndUpdate();
    }

    // ============ 主题 ============
    private void applyThemeFromConfig(JSONObject c) {
        JSONObject t = c.optJSONObject("theme");
        if (t == null) return;
        try { if (t.has("primary")) primary = Color.parseColor(t.getString("primary")); } catch (Exception ignored) {}
        try { if (t.has("onPrimary")) onPrimary = Color.parseColor(t.getString("onPrimary")); } catch (Exception ignored) {}
        try { if (t.has("primaryContainer")) primaryContainer = Color.parseColor(t.getString("primaryContainer")); } catch (Exception ignored) {}
        try { if (t.has("onPrimaryContainer")) onPrimaryContainer = Color.parseColor(t.getString("onPrimaryContainer")); } catch (Exception ignored) {}
        try { if (t.has("surface")) surface = Color.parseColor(t.getString("surface")); } catch (Exception ignored) {}
        try { if (t.has("onSurface")) onSurface = Color.parseColor(t.getString("onSurface")); } catch (Exception ignored) {}
        if (dark) {
            surface = Color.parseColor("#1C1B1F");
            onSurface = Color.parseColor("#E6E1E5");
            onSurfaceVariant = Color.parseColor("#CAC4D0");
            surfaceLow = Color.parseColor("#2B2930");
            outlineVariant = Color.parseColor("#49454F");
            secondaryContainer = Color.parseColor("#3A3541");
            onSecondaryContainer = Color.parseColor("#E8DEF8");
            primaryContainer = Color.parseColor("#4A4458");
            onPrimaryContainer = Color.parseColor("#EADDFF");
            primary = Color.parseColor("#D0BCFF");
        }
    }

    private int dp(float v) {
        return Math.round(TypedValue.applyDimension(TypedValue.COMPLEX_UNIT_DIP, v,
                getResources().getDisplayMetrics()));
    }
    private GradientDrawable rounded(int color, float radiusDp) {
        GradientDrawable d = new GradientDrawable();
        d.setShape(GradientDrawable.RECTANGLE);
        d.setColor(color);
        d.setCornerRadius(dp(radiusDp));
        return d;
    }
    private int withAlpha(int color, int a) {
        return Color.argb(a, Color.red(color), Color.green(color), Color.blue(color));
    }

    @Override
    protected void onDestroy() {
        super.onDestroy();
        polling = false;
        if (poller != null) poller.shutdownNow();
    }

    // ============ 图标工具 ============
    private ImageView icon(int res, int color, int sizeDp) {
        ImageView iv = new ImageView(this);
        iv.setImageResource(res);
        iv.setColorFilter(color);
        LinearLayout.LayoutParams lp = new LinearLayout.LayoutParams(dp(sizeDp), dp(sizeDp));
        iv.setLayoutParams(lp);
        iv.setScaleType(ImageView.ScaleType.FIT_CENTER);
        return iv;
    }

    /** M3 胶囊按钮（用 TextView 实现，彻底避开原生 Button 的 backgroundTint 染色问题） */
    private TextView pillButton(String text, int iconRes, int bg, int fg) {
        TextView t = new TextView(this);
        t.setText(text);
        t.setTextColor(fg);
        t.setTextSize(TypedValue.COMPLEX_UNIT_SP, 14);
        t.setTypeface(Typeface.DEFAULT_BOLD);
        t.setGravity(Gravity.CENTER);
        t.setBackground(rounded(bg, 24));
        t.setPadding(dp(16), dp(12), dp(16), dp(12));
        t.setMinHeight(dp(48));
        if (iconRes != 0) {
            Drawable d = getResources().getDrawable(iconRes);
            if (d != null) {
                d.setTint(fg);
                d.setBounds(0, 0, dp(18), dp(18));
                t.setCompoundDrawables(d, null, null, null);
                t.setCompoundDrawablePadding(dp(6));
            }
        }
        return t;
    }

    /** M3 圆形图标按钮 */
    private ImageView circleIconButton(int res, int bg, int fg, int sizeDp) {
        ImageView iv = icon(res, fg, sizeDp);
        iv.setBackground(rounded(bg, sizeDp / 2f));
        iv.setPadding(dp(8), dp(8), dp(8), dp(8));
        return iv;
    }

    // ============ 构建界面（照网页版）============
    private void buildUI() {
        getWindow().setStatusBarColor(surface);
        getWindow().setNavigationBarColor(surface);
        if (!dark) {
            getWindow().getDecorView().setSystemUiVisibility(
                    View.SYSTEM_UI_FLAG_LIGHT_STATUS_BAR | View.SYSTEM_UI_FLAG_LIGHT_NAVIGATION_BAR);
        }

        LinearLayout root = new LinearLayout(this);
        root.setOrientation(LinearLayout.VERTICAL);
        root.setBackgroundColor(surface);

        // ---------- 顶栏（浅紫底，高对比，确保任何系统主题下都可见）----------
        LinearLayout bar = new LinearLayout(this);
        bar.setOrientation(LinearLayout.HORIZONTAL);
        bar.setBackgroundColor(surface);
        bar.setGravity(Gravity.CENTER_VERTICAL);
        bar.setPadding(dp(16), dp(10), dp(12), dp(10));
        LinearLayout.LayoutParams barLp = new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, dp(68));

        // brand：紫色圆角方块信封 + TempMail + badge
        ImageView brandIcon = circleIconButton(R.drawable.ic_mail, primary, onPrimary, 40);
        LinearLayout.LayoutParams biLp = new LinearLayout.LayoutParams(dp(40), dp(40));
        biLp.rightMargin = dp(10);

        LinearLayout brandText = new LinearLayout(this);
        brandText.setOrientation(LinearLayout.VERTICAL);
        TextView tvName = new TextView(this);
        tvName.setText("monanemail");
        tvName.setTextColor(onSurface);
        tvName.setTextSize(TypedValue.COMPLEX_UNIT_SP, 17);
        tvName.setTypeface(Typeface.DEFAULT_BOLD);
        tvName.setMaxLines(1);
        tvName.setEllipsize(TextUtils.TruncateAt.END);
        tvBadge = new TextView(this);
        tvBadge.setText("临时邮箱");
        tvBadge.setTextColor(onSurfaceVariant);
        tvBadge.setTextSize(TypedValue.COMPLEX_UNIT_SP, 11);
        brandText.addView(tvName);
        brandText.addView(tvBadge);
        // brandText 不占满剩余宽度，避免把右侧按钮挤出屏幕
        LinearLayout.LayoutParams btLp = new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT, 0);
        btLp.rightMargin = dp(6);

        // 右侧：登录（右上角）+ 公告 + 主题（固定紧凑宽度，确保始终可见）
        TextView btnAuth = pillButton("登录", R.drawable.ic_person, primaryContainer, onPrimaryContainer);
        tvAuthLabel = btnAuth;
        btnAuth.setOnClickListener(v -> showLoginDialog());
        LinearLayout.LayoutParams baLp = new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.WRAP_CONTENT, dp(40));
        baLp.rightMargin = dp(4);

        // 公告按钮（右上角）
        ImageView btnNotice = circleIconButton(R.drawable.ic_campaign,
                primaryContainer, onPrimaryContainer, 40);
        btnNotice.setOnClickListener(v -> showAnnouncements(true));
        LinearLayout.LayoutParams bnLp = new LinearLayout.LayoutParams(dp(40), dp(40));
        bnLp.rightMargin = dp(4);

        ivTheme = circleIconButton(dark ? R.drawable.ic_light_mode : R.drawable.ic_dark_mode,
                primaryContainer, onPrimaryContainer, 40);
        LinearLayout.LayoutParams btLp2 = new LinearLayout.LayoutParams(dp(40), dp(40));
        ivTheme.setOnClickListener(v -> toggleTheme());

        bar.addView(brandIcon, biLp);
        bar.addView(brandText, btLp);
        bar.addView(btnAuth, baLp);
        bar.addView(btnNotice, bnLp);
        bar.addView(ivTheme, btLp2);
        root.addView(bar, barLp);
        // 顶栏下方 1dp 分隔线（替代脆弱的 LayerDrawable/InsetDrawable 边框）
        View barDivider = new View(this);
        barDivider.setBackgroundColor(outlineVariant);
        root.addView(barDivider, new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, dp(1)));

        // ---------- 主体 ----------
        ScrollView scroll = new ScrollView(this);
        scroll.setFillViewport(true);
        LinearLayout content = new LinearLayout(this);
        content.setOrientation(LinearLayout.VERTICAL);
        content.setPadding(dp(16), dp(16), dp(16), dp(32));

        // 邮箱卡片（浅紫圆角24）
        LinearLayout card = new LinearLayout(this);
        card.setOrientation(LinearLayout.VERTICAL);
        card.setBackground(rounded(surfaceLow, 24));
        card.setPadding(dp(24), dp(22), dp(24), dp(22));
        LinearLayout.LayoutParams cardLp = new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        cardLp.bottomMargin = dp(18);

        // 头部：@ 你的临时邮箱 ... 🔒 仅你可见（用真实锁图标）
        LinearLayout head = new LinearLayout(this);
        head.setOrientation(LinearLayout.HORIZONTAL);
        head.setGravity(Gravity.CENTER_VERTICAL);
        TextView at = new TextView(this);
        at.setText("@");
        at.setTextColor(primary);
        at.setTextSize(TypedValue.COMPLEX_UNIT_SP, 20);
        at.setPadding(0, 0, dp(6), 0);
        TextView headLabel = new TextView(this);
        headLabel.setText("你的临时邮箱");
        headLabel.setTextColor(onSurfaceVariant);
        headLabel.setTextSize(TypedValue.COMPLEX_UNIT_SP, 13);
        headLabel.setTypeface(Typeface.DEFAULT_BOLD);
        LinearLayout.LayoutParams hlLp = new LinearLayout.LayoutParams(0,
                ViewGroup.LayoutParams.WRAP_CONTENT, 1);
        TextView priv = new TextView(this);
        priv.setText("仅你可见");
        priv.setTextColor(primary);
        priv.setTextSize(TypedValue.COMPLEX_UNIT_SP, 11);
        priv.setBackground(rounded(primaryContainer, 12));
        priv.setPadding(dp(10), dp(4), dp(10), dp(4));
        Drawable lockD = getResources().getDrawable(R.drawable.ic_lock);
        if (lockD != null) {
            lockD.setTint(primary);
            lockD.setBounds(0, 0, dp(13), dp(13));
            priv.setCompoundDrawables(lockD, null, null, null);
            priv.setCompoundDrawablePadding(dp(4));
        }
        head.addView(at);
        head.addView(headLabel, hlLp);
        head.addView(priv);

        // 邮箱地址（紫色大字，可换行，点击复制）
        tvAddress = new TextView(this);
        tvAddress.setText("正在获取邮箱…");
        tvAddress.setTextColor(primary);
        tvAddress.setTextSize(TypedValue.COMPLEX_UNIT_SP, 20);
        tvAddress.setTypeface(Typeface.DEFAULT_BOLD);
        tvAddress.setTextIsSelectable(true);
        tvAddress.setPadding(0, dp(16), 0, dp(18));
        tvAddress.setOnClickListener(v -> copyAddress());

        // 两个胶囊按钮
        LinearLayout actions = new LinearLayout(this);
        actions.setOrientation(LinearLayout.HORIZONTAL);
        btnCopy = pillButton("复制", R.drawable.ic_copy, primaryContainer, onPrimaryContainer);
        btnSwitch = pillButton("切换邮箱", R.drawable.ic_swap, secondaryContainer, onSecondaryContainer);
        LinearLayout.LayoutParams cLp = new LinearLayout.LayoutParams(0, dp(48), 1);
        LinearLayout.LayoutParams sLp = new LinearLayout.LayoutParams(0, dp(48), 1);
        sLp.leftMargin = dp(12);
        btnCopy.setOnClickListener(v -> copyAddress());
        btnSwitch.setOnClickListener(v -> showLineSheet());
        actions.addView(btnCopy, cLp);
        actions.addView(btnSwitch, sLp);

        card.addView(head);
        card.addView(tvAddress);
        card.addView(actions);
        content.addView(card, cardLp);

        // 邮件区工具栏
        LinearLayout tool = new LinearLayout(this);
        tool.setOrientation(LinearLayout.HORIZONTAL);
        tool.setGravity(Gravity.CENTER_VERTICAL);
        tool.setPadding(dp(4), dp(2), dp(4), dp(10));
        TextView mailTitle = new TextView(this);
        mailTitle.setText("邮件");
        mailTitle.setTextColor(onSurface);
        mailTitle.setTextSize(TypedValue.COMPLEX_UNIT_SP, 20);
        mailTitle.setTypeface(Typeface.DEFAULT_BOLD);
        tvMailCount = new TextView(this);
        tvMailCount.setText("0 封");
        tvMailCount.setTextColor(onSurfaceVariant);
        tvMailCount.setTextSize(TypedValue.COMPLEX_UNIT_SP, 12);
        tvMailCount.setPadding(dp(10), 0, 0, 0);
        LinearLayout.LayoutParams mtLp = new LinearLayout.LayoutParams(0,
                ViewGroup.LayoutParams.WRAP_CONTENT, 1);
        refreshBtn = circleIconButton(R.drawable.ic_refresh, surfaceLow, onSurfaceVariant, 40);
        refreshBtn.setOnClickListener(v -> refreshInbox(true));
        tool.addView(mailTitle);
        tool.addView(tvMailCount, mtLp);
        tool.addView(refreshBtn);
        content.addView(tool);

        mailList = new LinearLayout(this);
        mailList.setOrientation(LinearLayout.VERTICAL);
        content.addView(mailList);

        scroll.addView(content, new ScrollView.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT));
        root.addView(scroll, new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, 0, 1));
        setContentView(root);

        renderMessages(store.messages());
    }

    private void addBottomBorder(LinearLayout v) {
        GradientDrawable d = new GradientDrawable();
        d.setShape(GradientDrawable.RECTANGLE);
        d.setColor(outlineVariant);
        v.setBackground(new android.graphics.drawable.LayerDrawable(new android.graphics.drawable.Drawable[]{
                new android.graphics.drawable.ColorDrawable(surface),
                new android.graphics.drawable.InsetDrawable(d, 0, dp(64), 0, 0)
        }));
    }

    // ============ M3 对话框框架 ============
    /** 通用 M3 卡片弹窗，返回 linear content 供填充 */
    private Dialog m3Dialog(boolean bottom, LinearLayout content) {
        LinearLayout wrap = new LinearLayout(this);
        wrap.setOrientation(LinearLayout.VERTICAL);
        if (bottom) {
            wrap.setBackground(roundedTop(surface, 28));
            wrap.setPadding(dp(20), dp(10), dp(20), dp(20));
            // 拖拽手柄
            View handle = new View(this);
            handle.setBackground(rounded(outlineVariant, 3));
            LinearLayout.LayoutParams hp = new LinearLayout.LayoutParams(dp(36), dp(5));
            hp.gravity = Gravity.CENTER_HORIZONTAL;
            hp.bottomMargin = dp(12);
            wrap.addView(handle, hp);
        } else {
            wrap.setBackground(rounded(surface, 28));
            wrap.setPadding(dp(24), dp(24), dp(24), dp(16));
        }
        wrap.addView(content, new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT));

        Dialog d = new Dialog(this);
        d.requestWindowFeature(Window.FEATURE_NO_TITLE);
        d.setContentView(wrap);
        android.view.Window w = d.getWindow();
        if (w != null) {
            w.setBackgroundDrawable(new ColorDrawable(Color.TRANSPARENT));
            w.setGravity(bottom ? Gravity.BOTTOM : Gravity.CENTER);
            w.setLayout(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        }
        return d;
    }
    private GradientDrawable roundedTop(int color, float radiusDp) {
        GradientDrawable d = new GradientDrawable();
        d.setShape(GradientDrawable.RECTANGLE);
        d.setColor(color);
        d.setCornerRadii(new float[]{dp(radiusDp), dp(radiusDp), dp(radiusDp), dp(radiusDp), 0, 0, 0, 0});
        return d;
    }
    private TextView dialogTitle(String text) {
        TextView t = new TextView(this);
        t.setText(text);
        t.setTextColor(onSurface);
        t.setTextSize(TypedValue.COMPLEX_UNIT_SP, 20);
        t.setTypeface(Typeface.DEFAULT_BOLD);
        t.setPadding(0, 0, 0, dp(14));
        return t;
    }
    /** M3 文字按钮 */
    private TextView textButton(String text, View.OnClickListener l) {
        TextView t = new TextView(this);
        t.setText(text);
        t.setTextColor(primary);
        t.setTextSize(TypedValue.COMPLEX_UNIT_SP, 14);
        t.setTypeface(Typeface.DEFAULT_BOLD);
        t.setGravity(Gravity.CENTER);
        t.setPadding(dp(16), dp(10), dp(16), dp(10));
        t.setMinHeight(dp(40));
        t.setOnClickListener(l);
        return t;
    }
    /** M3 填充按钮 */
    private TextView filledButton(String text, View.OnClickListener l) {
        TextView t = new TextView(this);
        t.setText(text);
        t.setTextColor(onPrimary);
        t.setTextSize(TypedValue.COMPLEX_UNIT_SP, 14);
        t.setTypeface(Typeface.DEFAULT_BOLD);
        t.setGravity(Gravity.CENTER);
        t.setBackground(rounded(primary, 20));
        t.setPadding(dp(16), dp(12), dp(16), dp(12));
        t.setMinHeight(dp(40));
        t.setOnClickListener(l);
        return t;
    }
    private LinearLayout buttonRow() {
        LinearLayout row = new LinearLayout(this);
        row.setOrientation(LinearLayout.HORIZONTAL);
        row.setGravity(Gravity.END | Gravity.CENTER_VERTICAL);
        row.setPadding(0, dp(8), 0, 0);
        return row;
    }
    private EditText m3Input(String hint) {
        EditText e = new EditText(this);
        e.setHint(hint);
        e.setTextColor(onSurface);
        e.setHintTextColor(onSurfaceVariant);
        GradientDrawable bg = rounded(surfaceLow, 12);
        bg.setStroke(dp(1), outlineVariant);
        e.setBackground(bg);
        e.setPadding(dp(14), dp(12), dp(14), dp(12));
        LinearLayout.LayoutParams lp = new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        lp.bottomMargin = dp(10);
        e.setLayoutParams(lp);
        return e;
    }

    // ============ 远程配置 ============
    private void loadRemoteConfig() {
        ApiClient.get("/api/app/config", data -> {
            JSONObject c = data.optJSONObject("config");
            if (c == null) return;
            cfg = c;
            store.setConfig(c);
            String remoteBase = c.optString("baseUrl", "");
            if (!remoteBase.isEmpty()) ApiClient.setBase(remoteBase);
            applyThemeFromConfig(c);
            JSONArray an = data.optJSONArray("announcements");
            if (an != null) store.setAnnouncements(an);
            if (tvBadge != null) tvBadge.setText(c.optString("slogan", "临时邮箱"));
        }, msg -> {});
    }
    private void loadLines() {
        ApiClient.get("/api/lines", data -> {
            lines = data.optJSONArray("lines");
            if (lines == null) lines = new JSONArray();
            updateBadge();
        }, msg -> {});
    }
    private void updateBadge() {
        if (tvBadge == null) return;
        for (int i = 0; i < lines.length(); i++) {
            JSONObject l = lines.optJSONObject(i);
            if (l != null && store.line().equals(l.optString("id"))) {
                tvBadge.setText(l.optString("suffix", "@outlook.com") + " · " + l.optString("brand", ""));
                return;
            }
        }
    }

    // ============ 邮箱 ============
    private void restoreMailbox() {
        String alias = store.alias();
        if (!alias.isEmpty()) tvAddress.setText(alias);
        updateBadge();
    }
    private boolean isCustomLine(String line) { return line != null && line.startsWith("custom-"); }
    private void generateMailbox() {
        tvAddress.setText("正在获取邮箱…");
        String line = store.line();
        if (isCustomLine(line)) {
            String domain = line.substring("custom-".length());
            String prefix = store.customPrefix();
            if (prefix.isEmpty()) { tvAddress.setText("请选小牌线路并设置前缀"); return; }
            ApiClient.get("/api/custom/generate", new String[][]{
                    {"prefix", prefix}, {"domain", domain}}, data -> {
                String alias = data.optString("alias", "");
                if (alias.isEmpty()) { tvAddress.setText("获取失败，点此重试"); return; }
                store.setMailbox(alias, "", line, "custom");
                tvAddress.setText(alias);
                updateBadge();
                syncToCloud();
                refreshInbox(false);
            }, msg -> tvAddress.setText("获取失败，点此重试"));
            return;
        }
        ApiClient.get("/api/alias/new", new String[][]{{"line", line}}, data -> {
            String alias = data.optString("alias", "");
            if (alias.isEmpty()) { tvAddress.setText("获取失败，点此重试"); return; }
            store.setMailbox(alias, data.optString("token", ""), line, data.optString("via", "hiomail"));
            tvAddress.setText(alias);
            updateBadge();
            syncToCloud();
            refreshInbox(false);
        }, msg -> tvAddress.setText("获取失败，点此重试"));
    }
    private void copyAddress() {
        String alias = store.alias();
        if (alias.isEmpty()) { toast("请先获取邮箱"); return; }
        ClipboardManager cm = (ClipboardManager) getSystemService(Context.CLIPBOARD_SERVICE);
        cm.setPrimaryClip(ClipData.newPlainText("email", alias));
        toast("邮箱已复制");
    }

    // ============ 收信 ============
    private void refreshInbox(boolean silent) {
        String alias = store.alias();
        if (alias.isEmpty()) return;
        if (isCustomLine(store.line())) {
            ApiClient.get("/api/custom/inbox", new String[][]{{"alias", alias}}, data -> {
                JSONArray msgs = data.optJSONArray("messages");
                if (msgs == null) msgs = new JSONArray();
                store.setMessages(msgs);
                renderMessages(msgs);
                tvMailCount.setText(msgs.length() + " 封");
            }, msg -> { if (!silent) toast("收信失败：" + msg); });
            return;
        }
        ApiClient.get("/api/inbox", new String[][]{
                {"line", store.line()}, {"alias", alias}, {"token", store.mailToken()}
        }, data -> {
            JSONArray msgs = data.optJSONArray("messages");
            if (msgs == null) msgs = new JSONArray();
            store.setMessages(msgs);
            renderMessages(msgs);
            tvMailCount.setText(msgs.length() + " 封");
        }, msg -> { if (!silent) toast("收信失败：" + msg); });
    }

    private void renderMessages(JSONArray msgs) {
        mailList.removeAllViews();
        if (msgs.length() == 0) {
            LinearLayout empty = new LinearLayout(this);
            empty.setOrientation(LinearLayout.VERTICAL);
            empty.setGravity(Gravity.CENTER);
            empty.setPadding(0, dp(40), 0, dp(30));
            // 真实矢量插画替代 emoji
            ImageView art = new ImageView(this);
            art.setImageResource(R.drawable.ic_empty_state);
            LinearLayout.LayoutParams ap = new LinearLayout.LayoutParams(dp(160), dp(160));
            ap.gravity = Gravity.CENTER_HORIZONTAL;
            art.setLayoutParams(ap);
            TextView h = new TextView(this);
            h.setText("收件箱是空的");
            h.setTextColor(onSurface);
            h.setTextSize(TypedValue.COMPLEX_UNIT_SP, 18);
            h.setTypeface(Typeface.DEFAULT_BOLD);
            h.setGravity(Gravity.CENTER);
            h.setPadding(0, dp(16), 0, dp(8));
            TextView p = new TextView(this);
            p.setText("把任意邮件发到上方邮箱地址，几秒内就会出现在这里。");
            p.setTextColor(onSurfaceVariant);
            p.setTextSize(TypedValue.COMPLEX_UNIT_SP, 13);
            p.setGravity(Gravity.CENTER);
            p.setPadding(dp(24), 0, dp(24), 0);
            empty.addView(art); empty.addView(h); empty.addView(p);
            mailList.addView(empty);
            return;
        }
        for (int i = 0; i < msgs.length(); i++) {
            JSONObject m = msgs.optJSONObject(i);
            if (m == null) continue;
            LinearLayout card = new LinearLayout(this);
            card.setOrientation(LinearLayout.VERTICAL);
            card.setBackground(rounded(surfaceLow, 16));
            card.setPadding(dp(16), dp(14), dp(16), dp(14));
            LinearLayout.LayoutParams lp = new LinearLayout.LayoutParams(
                    ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT);
            lp.bottomMargin = dp(10);
            TextView from = new TextView(this);
            from.setText("发件人：" + nz(m.optString("from", "")));
            from.setTextColor(onSurfaceVariant);
            from.setTextSize(TypedValue.COMPLEX_UNIT_SP, 11);
            TextView subj = new TextView(this);
            subj.setText(nz(m.optString("subject", "(无主题)")));
            subj.setTextColor(onSurface);
            subj.setTextSize(TypedValue.COMPLEX_UNIT_SP, 14);
            subj.setTypeface(Typeface.DEFAULT_BOLD);
            subj.setPadding(0, dp(4), 0, dp(4));
            TextView body = new TextView(this);
            String b = m.optString("body_text", "");
            if (b.length() > 160) b = b.substring(0, 160) + "…";
            body.setText(nz(b));
            body.setTextColor(onSurfaceVariant);
            body.setTextSize(TypedValue.COMPLEX_UNIT_SP, 12);
            card.addView(from); card.addView(subj); card.addView(body);
            mailList.addView(card, lp);
        }
    }
    private String nz(String s) { return TextUtils.isEmpty(s) ? "—" : s; }
    private void toast(String s) { Toast.makeText(this, s, Toast.LENGTH_SHORT).show(); }

    private void startPolling() {
        polling = true;
        JSONObject f = cfg.optJSONObject("functions");
        final int sec = f != null ? Math.max(2, f.optInt("autoRefreshSec", 3)) : 3;
        poller = Executors.newSingleThreadScheduledExecutor();
        poller.scheduleWithFixedDelay(() -> {
            if (polling) runOnUiThread(() -> refreshInbox(true));
        }, sec, sec, java.util.concurrent.TimeUnit.SECONDS);
    }
    private void toggleTheme() {
        dark = !dark;
        store.setTheme(dark ? "dark" : "light");
        recreate();
    }

    // ============ 线路选择（M3 底部弹层，按后缀分组 + 真实红绿灯图标）============
    // 折叠状态（跨弹层打开保留）
    private final java.util.Set<String> collapsedGroups = new java.util.HashSet<>();
    private boolean groupsInit = false;

    private int lineTab = 0; // 0=大牌 1=小牌
    // 小牌域名兜底（服务器下发后覆盖）
    private String[] customDomains = {"fmail.men", "exolinker.com", "mail-temp.info", "corpmail.club", "tempmailonline.co"};

    private void showLineSheet() {
        // 先拉取小牌域名列表（异步更新缓存），不阻塞弹层
        ApiClient.get("/api/custom/domains", null, d -> {
            org.json.JSONArray arr = d.optJSONArray("domains");
            if (arr != null && arr.length() > 0) {
                String[] tmp = new String[arr.length()];
                for (int i = 0; i < arr.length(); i++) tmp[i] = arr.optString(i);
                customDomains = tmp;
            }
        }, msg -> {});

        LinearLayout content = new LinearLayout(this);
        content.setOrientation(LinearLayout.VERTICAL);
        TextView title = dialogTitle("选择线路");
        content.addView(title);

        // 分类标签：大牌 / 小牌
        LinearLayout tabs = new LinearLayout(this);
        tabs.setOrientation(LinearLayout.HORIZONTAL);
        tabs.setPadding(dp(16), dp(4), dp(16), dp(10));
        TextView tabBig = tabButton("大牌 · 300", lineTab == 0);
        TextView tabSmall = tabButton("小牌 · 5", lineTab == 1);
        LinearLayout.LayoutParams tp = new LinearLayout.LayoutParams(0, dp(40), 1);
        tp.rightMargin = dp(8);
        LinearLayout.LayoutParams tp2 = new LinearLayout.LayoutParams(0, dp(40), 1);
        tabBig.setOnClickListener(v -> { lineTab = 0; reopenLineSheet(); });
        tabSmall.setOnClickListener(v -> { lineTab = 1; reopenLineSheet(); });
        tabs.addView(tabBig, tp);
        tabs.addView(tabSmall, tp2);
        content.addView(tabs);

        ScrollView sv = new ScrollView(this);
        LinearLayout box = new LinearLayout(this);
        box.setOrientation(LinearLayout.VERTICAL);
        box.setPadding(dp(4), dp(4), dp(4), dp(8));
        if (lineTab == 0) {
            buildBigLines(box);
        } else {
            buildSmallLines(box);
        }
        sv.addView(box);
        content.addView(sv, new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, 0, 1));
        LinearLayout row = buttonRow();
        row.addView(textButton("关闭", v -> { if (bottomDialog != null) bottomDialog.dismiss(); }));
        content.addView(row);
        bottomDialog = m3Dialog(true, content);
        bottomDialog.show();
    }

    private void reopenLineSheet() {
        if (bottomDialog != null && bottomDialog.isShowing()) bottomDialog.dismiss();
        showLineSheet();
    }

    private TextView tabButton(String text, boolean active) {
        TextView t = new TextView(this);
        t.setText(text);
        t.setGravity(Gravity.CENTER);
        t.setTextSize(TypedValue.COMPLEX_UNIT_SP, 14);
        t.setTypeface(Typeface.DEFAULT_BOLD);
        t.setTextColor(active ? onPrimary : onSurfaceVariant);
        t.setBackground(rounded(active ? primary : surfaceLow, 20));
        t.setPadding(dp(8), dp(8), dp(8), dp(8));
        return t;
    }

    /** 大牌：按品牌+通道分类分组、可折叠 */
    private void buildBigLines(LinearLayout box) {
        if (lines.length() == 0) { toast("线路加载中，请稍候"); loadLines(); return; }
        Map<String, List<JSONObject>> groups = new LinkedHashMap<>();
        for (int i = 0; i < lines.length(); i++) {
            JSONObject l = lines.optJSONObject(i);
            if (l == null) continue;
            String key = l.optString("category", "");
            if (key.isEmpty()) key = l.optString("suffix", "@outlook.com");
            groups.computeIfAbsent(key, k -> new ArrayList<>()).add(l);
        }
        if (!groupsInit) {
            groupsInit = true;
            boolean firstGroup = true;
            for (String k : groups.keySet()) {
                if (firstGroup) { firstGroup = false; continue; }
                collapsedGroups.add(k);
            }
        }
        for (Map.Entry<String, List<JSONObject>> e : groups.entrySet()) {
            box.addView(buildLineGroup(e.getKey(), e.getValue(), !collapsedGroups.contains(e.getKey())));
        }
    }

    /** 小牌：5 个自定义域名 + 自定义前缀输入 */
    private void buildSmallLines(LinearLayout box) {
        TextView tip = new TextView(this);
        tip.setText("小牌邮箱可自定义前缀，适合通用注册（部分应用验证只收大牌邮箱）");
        tip.setTextColor(onSurfaceVariant);
        tip.setTextSize(TypedValue.COMPLEX_UNIT_SP, 12);
        tip.setPadding(dp(12), dp(6), dp(12), dp(12));
        box.addView(tip);

        EditText prefixEt = new EditText(this);
        prefixEt.setHint("自定义前缀（如 monan888）");
        prefixEt.setText(store.customPrefix());
        prefixEt.setSingleLine(true);
        prefixEt.setTextColor(onSurface);
        prefixEt.setHintTextColor(onSurfaceVariant);
        prefixEt.setTextSize(TypedValue.COMPLEX_UNIT_SP, 14);
        prefixEt.setBackground(rounded(surfaceLow, 12));
        prefixEt.setPadding(dp(14), dp(12), dp(14), dp(12));
        LinearLayout.LayoutParams pet = new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        pet.leftMargin = dp(12); pet.rightMargin = dp(12); pet.bottomMargin = dp(14);
        box.addView(prefixEt, pet);

        for (String domain : customDomains) {
            LinearLayout row = new LinearLayout(this);
            row.setOrientation(LinearLayout.HORIZONTAL);
            row.setGravity(Gravity.CENTER_VERTICAL);
            android.graphics.drawable.GradientDrawable gd = rounded(surface, 16);
            gd.setStroke(1, Color.parseColor("#E7E0EC"));
            row.setBackground(gd);
            row.setPadding(dp(16), dp(15), dp(14), dp(15));
            LinearLayout.LayoutParams lp = new LinearLayout.LayoutParams(
                    ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT);
            lp.bottomMargin = dp(12);
            row.setLayoutParams(lp);
            LinearLayout info = new LinearLayout(this);
            info.setOrientation(LinearLayout.VERTICAL);
            info.setLayoutParams(new LinearLayout.LayoutParams(0,
                    ViewGroup.LayoutParams.WRAP_CONTENT, 1));
            TextView nm = new TextView(this);
            String cur = store.line();
            boolean active = cur.equals("custom-" + domain);
            nm.setText("@" + domain + (active ? "  · 当前" : ""));
            nm.setTextColor(onSurface);
            nm.setTextSize(TypedValue.COMPLEX_UNIT_SP, 14);
            TextView meta = new TextView(this);
            meta.setText("小牌 · 自定义前缀");
            meta.setTextColor(primary);
            meta.setTextSize(TypedValue.COMPLEX_UNIT_SP, 11);
            meta.setPadding(0, dp(6), 0, 0);
            info.addView(nm); info.addView(meta);
            row.addView(info);
            row.setOnClickListener(v -> {
                String prefix = prefixEt.getText().toString().trim().toLowerCase();
                if (prefix.length() < 3) { toast("请先输入至少 3 位前缀"); return; }
                store.setCustomPrefix(prefix);
                store.setMailbox("", "", "custom-" + domain, "custom");
                updateBadge();
                toast("已选小牌 " + domain + "，正在生成邮箱");
                generateMailbox();
                if (bottomDialog != null) bottomDialog.dismiss();
            });
            box.addView(row);
        }
    }

    private Dialog bottomDialog;

    /** 单个可折叠分组：表头=真实后缀，点表头展开/收起 */
    private View buildLineGroup(String suffix, List<JSONObject> items, boolean expanded) {
        LinearLayout group = new LinearLayout(this);
        group.setOrientation(LinearLayout.VERTICAL);
        group.setBackground(rounded(surfaceLow, 18));
        LinearLayout.LayoutParams gp = new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        gp.bottomMargin = dp(16);
        group.setLayoutParams(gp);

        // 表头
        LinearLayout head = new LinearLayout(this);
        head.setOrientation(LinearLayout.HORIZONTAL);
        head.setGravity(Gravity.CENTER_VERTICAL);
        head.setPadding(dp(14), dp(15), dp(14), dp(15));
        ImageView gIcon = icon(R.drawable.ic_mail, primary, 22);
        LinearLayout.LayoutParams giLp = new LinearLayout.LayoutParams(dp(22), dp(22));
        giLp.rightMargin = dp(12);
        LinearLayout gInfo = new LinearLayout(this);
        gInfo.setOrientation(LinearLayout.VERTICAL);
        gInfo.setLayoutParams(new LinearLayout.LayoutParams(0,
                ViewGroup.LayoutParams.WRAP_CONTENT, 1));
        TextView gName = new TextView(this);
        gName.setText(suffix);
        gName.setTextColor(onSurface);
        gName.setTextSize(TypedValue.COMPLEX_UNIT_SP, 15);
        gName.setTypeface(Typeface.DEFAULT_BOLD);
        TextView gSub = new TextView(this);
        String brand = items.isEmpty() ? "" : items.get(0).optString("brand", "");
        gSub.setText(brand + " · " + items.size() + " 条线路");
        gSub.setTextColor(onSurfaceVariant);
        gSub.setTextSize(TypedValue.COMPLEX_UNIT_SP, 11);
        gSub.setPadding(0, dp(3), 0, 0);
        gInfo.addView(gName);
        gInfo.addView(gSub);
        ImageView arrow = icon(R.drawable.ic_expand_more, onSurfaceVariant, 20);
        arrow.setRotation(expanded ? 180 : 0);
        head.addView(gIcon, giLp);
        head.addView(gInfo);
        head.addView(arrow);
        group.addView(head);

        // 分隔线
        View div = new View(this);
        div.setBackgroundColor(outlineVariant);
        group.addView(div, new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, 1));

        // 线路列表
        LinearLayout itemsBox = new LinearLayout(this);
        itemsBox.setOrientation(LinearLayout.VERTICAL);
        itemsBox.setPadding(dp(10), dp(12), dp(10), dp(12));
        itemsBox.setVisibility(expanded ? View.VISIBLE : View.GONE);
        for (JSONObject l : items) itemsBox.addView(lineRow(l));
        group.addView(itemsBox);

        head.setOnClickListener(v -> {
            boolean willExpand = itemsBox.getVisibility() == View.GONE;
            itemsBox.setVisibility(willExpand ? View.VISIBLE : View.GONE);
            if (willExpand) collapsedGroups.remove(suffix);
            else collapsedGroups.add(suffix);
            arrow.animate().rotation(willExpand ? 180 : 0).setDuration(180).start();
        });
        return group;
    }

    private View lineRow(JSONObject l) {
        String id = l.optString("id");
        String name = l.optString("name");
        String via = l.optString("via");
        String viaName = "hiomail".equals(via) ? "HioMail" : "Temphotmail";
        LinearLayout row = new LinearLayout(this);
        row.setOrientation(LinearLayout.HORIZONTAL);
        row.setGravity(Gravity.CENTER_VERTICAL);
        row.setBackground(rounded(surface, 16));
        int stroke = Color.parseColor("#E7E0EC");
        android.graphics.drawable.GradientDrawable gd = rounded(surface, 16);
        gd.setStroke(1, stroke);
        row.setBackground(gd);
        row.setPadding(dp(16), dp(15), dp(14), dp(15));
        LinearLayout.LayoutParams lp = new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        lp.bottomMargin = dp(12);
        row.setLayoutParams(lp);
        LinearLayout info = new LinearLayout(this);
        info.setOrientation(LinearLayout.VERTICAL);
        info.setLayoutParams(new LinearLayout.LayoutParams(0,
                ViewGroup.LayoutParams.WRAP_CONTENT, 1));
        TextView nm = new TextView(this);
        nm.setText(name + (id.equals(store.line()) ? "  · 当前" : ""));
        nm.setTextColor(onSurface);
        nm.setTextSize(TypedValue.COMPLEX_UNIT_SP, 14);
        TextView meta = new TextView(this);
        // 显示真实后缀 + API 来源（与网页版一致）
        meta.setText(l.optString("suffix", "@outlook.com") + " · " + viaName);
        meta.setTextColor(primary);
        meta.setTextSize(TypedValue.COMPLEX_UNIT_SP, 11);
        meta.setPadding(0, dp(7), 0, 0);
        info.addView(nm); info.addView(meta);
        ImageView light = icon(R.drawable.ic_dot, Color.parseColor("#9E9E9E"), 12);
        light.setPadding(dp(10), 0, dp(2), 0);
        row.addView(info); row.addView(light);
        row.setOnClickListener(v -> {
            store.setMailbox("", store.mailToken(), id, via);
            updateBadge();
            toast("已选 " + name + "，正在生成邮箱");
            generateMailbox();
            if (bottomDialog != null) bottomDialog.dismiss();
        });
        pingOne(id, light);
        return row;
    }
    private void pingOne(String id, ImageView light) {
        ApiClient.get("/api/ping", new String[][]{{"line", id}}, data -> {
            String level = data.optString("level", "red");
            int c = "green".equals(level) ? Color.parseColor("#1B9E4B")
                    : "yellow".equals(level) ? Color.parseColor("#F9A825")
                    : Color.parseColor("#D32F2F");
            light.setColorFilter(c);
        }, msg -> light.setColorFilter(Color.parseColor("#D32F2F")));
    }

    // ============ 公告 / 更新（M3 对话框）============
    private void checkAnnouncementsAndUpdate() {
        new android.os.Handler().postDelayed(() -> {
            JSONArray an = store.announcements();
            for (int i = 0; i < an.length(); i++) {
                JSONObject a = an.optJSONObject(i);
                if (a != null && !store.announceRead(a.optString("id"))) {
                    showAnnounceDialog(a); break;
                }
            }
            checkUpdate();
        }, 900);
    }
    private void showAnnounceDialog(JSONObject a) {
        store.markAnnounceRead(a.optString("id"));
        LinearLayout content = new LinearLayout(this);
        content.setOrientation(LinearLayout.VERTICAL);
        content.addView(dialogTitle(a.optString("title", "公告")));
        TextView msg = new TextView(this);
        msg.setText(a.optString("content", ""));
        msg.setTextColor(onSurfaceVariant);
        msg.setTextSize(TypedValue.COMPLEX_UNIT_SP, 14);
        content.addView(msg);
        LinearLayout row = buttonRow();
        final Dialog[] holder = new Dialog[1];
        row.addView(textButton("知道了", v -> holder[0].dismiss()));
        content.addView(row);
        holder[0] = m3Dialog(false, content);
        holder[0].show();
    }

    /** 公告中心：M3 卡片列表，展示全部公告 */
    private void showAnnouncements(boolean force) {
        JSONArray an = store.announcements();
        LinearLayout content = new LinearLayout(this);
        content.setOrientation(LinearLayout.VERTICAL);
        content.addView(dialogTitle("公告"));
        if (an.length() == 0) {
            TextView empty = new TextView(this);
            empty.setText("暂无公告");
            empty.setTextColor(onSurfaceVariant);
            empty.setTextSize(TypedValue.COMPLEX_UNIT_SP, 14);
            empty.setPadding(0, dp(12), 0, dp(12));
            content.addView(empty);
        } else {
            ScrollView sv = new ScrollView(this);
            LinearLayout box = new LinearLayout(this);
            box.setOrientation(LinearLayout.VERTICAL);
            for (int i = 0; i < an.length(); i++) {
                JSONObject a = an.optJSONObject(i);
                if (a == null) continue;
                box.addView(announceCard(a));
            }
            sv.addView(box);
            content.addView(sv, new LinearLayout.LayoutParams(
                    ViewGroup.LayoutParams.MATCH_PARENT, dp(420)));
        }
        final Dialog[] holder = new Dialog[1];
        LinearLayout row = buttonRow();
        row.addView(textButton("刷新", v -> {
            holder[0].dismiss();
            ApiClient.get("/api/app/announcements", data -> {
                JSONArray list = data.optJSONArray("announcements");
                if (list != null) store.setAnnouncements(list);
                showAnnouncements(true);
            }, msg -> toast("刷新失败"));
        }));
        TextView close = textButton("关闭", v -> holder[0].dismiss());
        LinearLayout.LayoutParams cp = new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        cp.leftMargin = dp(8);
        row.addView(close, cp);
        content.addView(row);
        holder[0] = m3Dialog(false, content);
        holder[0].show();
        // 标记全部已读
        for (int i = 0; i < an.length(); i++) {
            JSONObject a = an.optJSONObject(i);
            if (a != null) store.markAnnounceRead(a.optString("id"));
        }
    }
    private View announceCard(JSONObject a) {
        LinearLayout card = new LinearLayout(this);
        card.setOrientation(LinearLayout.VERTICAL);
        card.setBackground(rounded(surfaceLow, 20));
        card.setPadding(dp(16), dp(14), dp(16), dp(14));
        LinearLayout.LayoutParams lp = new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        lp.bottomMargin = dp(10);
        String kind = a.optString("kind", "info");
        String kindText = "warn".equals(kind) ? "提醒" : "info".equals(kind) ? "通知" : "公告";
        int chipBg = "warn".equals(kind) ? Color.parseColor("#FFDDD2")
                : "info".equals(kind) ? Color.parseColor("#D0E4FF") : primaryContainer;
        int chipFg = "warn".equals(kind) ? Color.parseColor("#B3261E")
                : "info".equals(kind) ? Color.parseColor("#0842A0") : primary;
        TextView chip = new TextView(this);
        chip.setText(kindText);
        chip.setTextColor(chipFg);
        chip.setTextSize(TypedValue.COMPLEX_UNIT_SP, 11);
        chip.setTypeface(Typeface.DEFAULT_BOLD);
        chip.setBackground(rounded(chipBg, 12));
        chip.setPadding(dp(10), dp(3), dp(10), dp(3));
        TextView title = new TextView(this);
        title.setText(a.optString("title", "公告"));
        title.setTextColor(onSurface);
        title.setTextSize(TypedValue.COMPLEX_UNIT_SP, 15);
        title.setTypeface(Typeface.DEFAULT_BOLD);
        title.setPadding(0, dp(10), 0, dp(4));
        TextView body = new TextView(this);
        body.setText(a.optString("content", ""));
        body.setTextColor(onSurfaceVariant);
        body.setTextSize(TypedValue.COMPLEX_UNIT_SP, 13);
        long t = a.optLong("time", 0);
        if (t > 0) {
            java.text.SimpleDateFormat sdf = new java.text.SimpleDateFormat("yyyy-MM-dd HH:mm", java.util.Locale.getDefault());
            TextView time = new TextView(this);
            time.setText(sdf.format(new java.util.Date(t * 1000)));
            time.setTextColor(onSurfaceVariant);
            time.setTextSize(TypedValue.COMPLEX_UNIT_SP, 10);
            time.setPadding(0, dp(8), 0, 0);
            card.addView(chip); card.addView(title); card.addView(body); card.addView(time);
        } else {
            card.addView(chip); card.addView(title); card.addView(body);
        }
        return card;
    }
    private void checkUpdate() {
        JSONObject u = cfg.optJSONObject("update");
        if (u == null) return;
        int serverCode = u.optInt("versionCode", 0);
        if (serverCode <= Store.LOCAL_VERSION_CODE) return;
        String url = u.optString("apkUrl", "");
        String note = u.optString("note", "新版本可用");
        String vname = u.optString("versionName", "");
        LinearLayout content = new LinearLayout(this);
        content.setOrientation(LinearLayout.VERTICAL);
        content.addView(dialogTitle("发现新版本 " + vname));
        TextView msg = new TextView(this);
        msg.setText(note + "\n\n当前 " + Store.LOCAL_VERSION_NAME + " → " + vname);
        msg.setTextColor(onSurfaceVariant);
        msg.setTextSize(TypedValue.COMPLEX_UNIT_SP, 14);
        content.addView(msg);
        LinearLayout row = buttonRow();
        final Dialog[] holder = new Dialog[1];
        row.addView(textButton("稍后", v -> holder[0].dismiss()));
        TextView go = textButton("立即更新", v -> {
            if (!url.isEmpty()) {
                try { startActivity(new Intent(Intent.ACTION_VIEW, Uri.parse(url))); }
                catch (Exception e) { toast("无法打开下载链接"); }
            }
            holder[0].dismiss();
        });
        LinearLayout.LayoutParams gp = new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        gp.leftMargin = dp(8);
        row.addView(go, gp);
        content.addView(row);
        holder[0] = m3Dialog(false, content);
        holder[0].show();
    }

    // ============ 登录 / 云端（M3 对话框）============
    private void showLoginDialog() {
        LinearLayout content = new LinearLayout(this);
        content.setOrientation(LinearLayout.VERTICAL);
        content.addView(dialogTitle("账号（可选）"));
        EditText etUser = m3Input("用户名");
        EditText etPass = m3Input("密码");
        etPass.setInputType(android.text.InputType.TYPE_CLASS_TEXT
                | android.text.InputType.TYPE_TEXT_VARIATION_PASSWORD);
        content.addView(etUser); content.addView(etPass);

        LinearLayout row = buttonRow();
        final Dialog[] holder = new Dialog[1];
        if (!store.token().isEmpty()) {
            TextView status = new TextView(this);
            status.setText("已登录：" + store.username());
            status.setTextColor(onSurfaceVariant);
            status.setTextSize(TypedValue.COMPLEX_UNIT_SP, 13);
            content.addView(status);
            row.addView(textButton("退出", v -> { holder[0].dismiss(); logout(); }));
            TextView pull = textButton("云端恢复", v -> { holder[0].dismiss(); pullFromCloud(); });
            LinearLayout.LayoutParams pp = new LinearLayout.LayoutParams(
                    ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT);
            pp.leftMargin = dp(8);
            row.addView(pull, pp);
        } else {
            row.addView(textButton("取消", v -> holder[0].dismiss()));
            TextView reg = textButton("注册", v -> {
                holder[0].dismiss();
                doAuth("/api/auth/register", etUser.getText().toString(), etPass.getText().toString());
            });
            LinearLayout.LayoutParams rp = new LinearLayout.LayoutParams(
                    ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT);
            rp.leftMargin = dp(8);
            row.addView(reg, rp);
            TextView login = textButton("登录", v -> {
                holder[0].dismiss();
                doAuth("/api/auth/login", etUser.getText().toString(), etPass.getText().toString());
            });
            LinearLayout.LayoutParams lp = new LinearLayout.LayoutParams(
                    ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT);
            lp.leftMargin = dp(8);
            row.addView(login, lp);
        }
        content.addView(row);
        if (!store.username().isEmpty()) etUser.setText(store.username());
        holder[0] = m3Dialog(false, content);
        holder[0].show();
    }
    private void doAuth(String path, String user, String pass) {
        if (user.isEmpty() || pass.isEmpty()) { toast("请输入账号和密码"); return; }
        ApiClient.get(path, new String[][]{{"username", user}, {"password", pass}}, data -> {
            store.setToken(data.optString("token", ""));
            store.setUsername(data.optString("username", user));
            tvAuthLabel.setText(data.optString("username", user));
            toast("登录成功");
            pullFromCloud();
        }, msg -> toast("登录失败：" + msg));
    }
    private void logout() {
        ApiClient.get("/api/auth/logout", new String[][]{{"token", store.token()}}, d -> {}, m -> {});
        store.setToken(""); store.setUsername("");
        tvAuthLabel.setText("登录");
        toast("已退出");
    }
    private void syncToCloud() {
        if (store.token().isEmpty()) return;
        String mb = store.alias().isEmpty() ? "{}" :
                "{\"" + store.alias() + "\":{\"alias\":\"" + store.alias()
                        + "\",\"token\":\"" + store.mailToken()
                        + "\",\"line\":\"" + store.line() + "\"}}";
        ApiClient.get("/api/user/sync", new String[][]{
                {"token", store.token()}, {"activeId", store.alias()},
                {"mailboxes", mb}, {"emails", store.messages().toString()}
        }, d -> {}, m -> {});
    }
    private void pullFromCloud() {
        if (store.token().isEmpty()) { toast("请先登录"); return; }
        ApiClient.get("/api/user/pull", new String[][]{{"token", store.token()}}, data -> {
            JSONObject mb = data.optJSONObject("mailboxes");
            JSONArray em = data.optJSONArray("emails");
            if (em != null) { store.setMessages(em); renderMessages(em); tvMailCount.setText(em.length() + " 封"); }
            if (mb != null) {
                Iterator<String> keys = mb.keys();
                while (keys.hasNext()) {
                    JSONObject one = mb.optJSONObject(keys.next());
                    if (one != null && !TextUtils.isEmpty(one.optString("alias"))) {
                        store.setMailbox(one.optString("alias"), one.optString("token"),
                                one.optString("line", store.line()), one.optString("via", store.via()));
                        tvAddress.setText(one.optString("alias"));
                        updateBadge();
                        break;
                    }
                }
            }
            toast("已从云端恢复");
        }, msg -> toast("恢复失败：" + msg));
    }
}
