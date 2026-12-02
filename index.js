(function () {
    "use strict";

    // ============================================================
    //  Custom Badges (Beta) – Made by S1paQ
    //  Eigene Profil-Badges mit eigenem Bild für dich und andere.
    //  Verwaltung: Endcord → Plugins → Custom Badges (Beta) → Einstellungen
    // ============================================================

    const VERSION = "1.0.0";
    const vd = vendetta;
    const metro = vd.metro;
    const common = metro.common;
    const React = common.React;
    const RN = common.ReactNative;
    const h = React.createElement;
    const View = RN.View, Text = RN.Text, Image = RN.Image, Pressable = RN.Pressable,
        ScrollView = RN.ScrollView, TextInput = RN.TextInput, Switch = RN.Switch;
    const patcher = vd.patcher;
    const S = vd.plugin.storage;

    const ID_PREFIX = "s1paq_cb_";
    const MAX_NAME = 64;
    const MAX_FILE_BYTES = 1024 * 1024;
    const REACT_EMOJI = "🏅";
    const SNOWFLAKE = /^\d{15,21}$/;

    const C = {
        bg: "#1e1f22", card: "#2b2d31", card2: "#313338", line: "#3f4147",
        text: "#f2f3f5", muted: "#b5bac1", faint: "#80848e",
        brand: "#5865f2", brandDark: "#4752c4", gold: "#f0b232",
        green: "#23a55a", red: "#da373c",
    };

    // ---------------- Hilfsfunktionen ----------------

    function toast(text) {
        try { vd.ui.toasts.showToast(String(text)); } catch (e) { }
    }
    function errText(e) {
        return (e && e.message) ? e.message : String(e);
    }
    function clone(x) {
        return JSON.parse(JSON.stringify(x));
    }
    function newId() {
        return Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
    }
    function store(name) {
        try { return metro.findByStoreName(name); } catch (e) { return null; }
    }
    function myId() {
        try {
            const u = store("UserStore").getCurrentUser();
            return u ? String(u.id) : "";
        } catch (e) { return ""; }
    }
    function getUser(id) {
        try { return store("UserStore").getUser(id) || null; } catch (e) { return null; }
    }
    function userName(id) {
        if (id === "me") return "Ich";
        const u = getUser(id);
        if (!u) return "ID " + id;
        return u.globalName || u.global_name || u.username || ("ID " + id);
    }
    function userAvatar(id) {
        const u = getUser(id === "me" ? myId() : id);
        if (!u || typeof u.getAvatarURL !== "function") return null;
        try {
            const a = u.getAvatarURL(undefined, 64, false);
            if (typeof a === "string") return { uri: a };
            if (a && typeof a.uri === "string") return a;
        } catch (e) { }
        return null;
    }
    function isImage(v) {
        return typeof v === "string" && (/^data:image\//i.test(v) || /^https:\/\/\S+$/i.test(v));
    }
    function parseUserInput(text) {
        const t = String(text || "").trim();
        if (!t) return null;
        if (/^(ich|me|mich)$/i.test(t)) return "me";
        const m = t.match(/^<@!?(\d{15,21})>$/);
        if (m) return m[1];
        if (SNOWFLAKE.test(t)) return t;
        return null;
    }

    // ---------------- Speicher ----------------

    const DEFAULT_OPTS = {
        enabled: true,          // Plugin-Badges überhaupt anzeigen
        position: "start",      // vor ("start") oder nach ("end") den Discord-Badges
        hideReal: false,        // Discord-Badges ausblenden, wenn jemand Custom Badges hat
        reaction: true,         // 🏅-Reaktion öffnet das Badge-Menü
    };

    let BADGES = [];
    let OPTS = clone(DEFAULT_OPTS);

    function load() {
        try { BADGES = Array.isArray(S.badges) ? clone(S.badges) : []; } catch (e) { BADGES = []; }
        BADGES = BADGES.filter(b => b && typeof b === "object" && b.id).map(normalizeBadge);
        let saved = {};
        try { saved = S.opts && typeof S.opts === "object" ? clone(S.opts) : {}; } catch (e) { saved = {}; }
        OPTS = Object.assign(clone(DEFAULT_OPTS), saved);
    }

    function normalizeBadge(b) {
        const users = Array.isArray(b.users) ? b.users.map(String).filter(u => u === "me" || SNOWFLAKE.test(u)) : ["me"];
        const unique = [];
        users.forEach(u => { if (unique.indexOf(u) === -1) unique.push(u); });
        return {
            id: String(b.id),
            name: String(b.name || "Badge").slice(0, MAX_NAME),
            image: isImage(b.image) ? b.image : "",
            enabled: b.enabled !== false,
            users: unique,
            created: Number(b.created) || Date.now(),
        };
    }

    const listeners = [];
    function onChange(fn) {
        listeners.push(fn);
        return () => {
            const i = listeners.indexOf(fn);
            if (i !== -1) listeners.splice(i, 1);
        };
    }

    function save() {
        try { S.badges = clone(BADGES); } catch (e) { toast("Speichern fehlgeschlagen: " + errText(e)); }
        try { S.opts = clone(OPTS); } catch (e) { }
        badgeCache = {};
        redrawProfiles();
        listeners.slice().forEach(fn => { try { fn(); } catch (e) { } });
    }

    function redrawProfiles() {
        ["UserStore", "UserProfileStore"].forEach(n => {
            try { const s = store(n); if (s && s.emitChange) s.emitChange(); } catch (e) { }
        });
    }

    function badgeHasUser(b, userId, me) {
        if (b.users.indexOf(userId) !== -1) return true;
        return !!me && userId === me && b.users.indexOf("me") !== -1;
    }

    function badgesFor(userId) {
        const me = myId();
        return BADGES.filter(b => b.enabled && b.image && badgeHasUser(b, userId, me));
    }

    // ---------------- Badges in Discords Profil ----------------

    let sources = {};      // Badge-ID → Bild
    let badgeCache = {};   // gleiche Objekte, damit Discord nicht dauernd neu zeichnet
    let unpatches = [];

    function profileBadge(b) {
        const id = ID_PREFIX + b.id;
        const key = id + "|" + b.name + "|" + b.image.length + "|" + b.image.slice(-24);
        if (badgeCache[key]) return badgeCache[key];
        sources[id] = b.image;
        const obj = { id: id, description: b.name, icon: "dummy", iconSrc: b.image };
        badgeCache[key] = obj;
        return obj;
    }

    function isOurBadgeId(id) {
        return typeof id === "string" && id.indexOf(ID_PREFIX) === 0 && !!sources[id];
    }

    function extendBadges(userId, list) {
        if (!OPTS.enabled) return list;
        const mine = badgesFor(String(userId));
        if (!mine.length) return list;
        const extra = mine.map(profileBadge);
        const base = OPTS.hideReal ? list.filter(x => x && typeof x.id === "string" && x.id.indexOf(ID_PREFIX) !== 0 && /^(gb-|ec_)/.test(x.id)) : list;
        return OPTS.position === "end" ? base.concat(extra) : extra.concat(base);
    }

    function withSource(props) {
        if (!props || !isOurBadgeId(props.id)) return props;
        return Object.assign({}, props, { source: { uri: sources[props.id] } });
    }

    function patchProfiles() {
        const useBadges = metro.findByName("useBadges", false);
        if (!useBadges || typeof useBadges.default !== "function") throw new Error("Discords Profil-Badges wurden nicht gefunden");

        unpatches.push(patcher.instead("default", useBadges, function (args, original) {
            const result = original.apply(this, args);
            const userId = args[0] && args[0].userId;
            if (!userId || !Array.isArray(result)) return result;
            try { return extendBadges(userId, result); } catch (e) { return result; }
        }));

        const badge = metro.findByName("ProfileBadge", false);
        if (badge && typeof badge.default === "function") {
            unpatches.push(patcher.before("default", badge, function (args) {
                args[0] = withSource(args[0]);
            }));
        } else {
            const runtime = metro.findByProps("jsx", "jsxs");
            const check = function (args) {
                const type = args[0];
                const name = typeof type === "function" ? type.name : (type && type.type ? type.type.name : undefined);
                if (name === "ProfileBadge") args[1] = withSource(args[1]);
            };
            if (runtime) {
                unpatches.push(patcher.before("jsx", runtime, check));
                unpatches.push(patcher.before("jsxs", runtime, check));
            }
        }

        const ids = metro.findByProps("resolveProfileBadgeId");
        ["resolveProfileBadgeId", "toProfileBadgeLegacyId"].forEach(key => {
            if (ids && typeof ids[key] === "function") {
                unpatches.push(patcher.instead(key, ids, function (args, original) {
                    return isOurBadgeId(args[0]) ? args[0] : original.apply(this, args);
                }));
            }
        });
    }

    // ---------------- 🏅-Reaktion ----------------

    function patchReaction() {
        const actions = metro.findByProps("addReaction", "removeReaction");
        if (!actions || typeof actions.addReaction !== "function") return;
        unpatches.push(patcher.instead("addReaction", actions, function (args, original) {
            const emoji = args[2];
            if (OPTS.reaction && emoji && !emoji.id && emoji.name === REACT_EMOJI) {
                let author = null;
                try {
                    const msg = store("MessageStore").getMessage(args[0], args[1]);
                    author = msg && msg.author ? String(msg.author.id) : null;
                } catch (e) { }
                if (author) {
                    setTimeout(() => openAssignMenu(author), 50);
                    return Promise.resolve();
                }
            }
            return original.apply(this, args);
        }));
    }

    // ---------------- /badges Befehl ----------------

    function registerCommand() {
        try {
            const off = vd.commands.registerCommand({
                name: "badges",
                displayName: "badges",
                description: "Custom Badges: Badges für einen Nutzer an- oder abwählen",
                displayDescription: "Custom Badges: Badges für einen Nutzer an- oder abwählen",
                options: [{
                    name: "user",
                    displayName: "user",
                    description: "Nutzer (leer = du selbst)",
                    displayDescription: "Nutzer (leer = du selbst)",
                    type: 6,
                    required: false,
                }],
                applicationId: "-1",
                inputType: 1,
                type: 1,
                execute: function (args) {
                    const opt = (args || []).filter(a => a && a.name === "user")[0];
                    const target = opt && opt.value ? String(opt.value) : myId();
                    setTimeout(() => openAssignMenu(target), 50);
                },
            });
            if (typeof off === "function") unpatches.push(off);
        } catch (e) {
            vd.logger.warn("Custom Badges: /badges konnte nicht registriert werden", e);
        }
    }

    // ---------------- Bilder auswählen ----------------

    function nativeModule(name) {
        try {
            const reg = RN.TurboModuleRegistry;
            const m = reg && typeof reg.get === "function" ? reg.get(name) : null;
            if (m) return m;
        } catch (e) { }
        try { return RN.NativeModules ? RN.NativeModules[name] : null; } catch (e) { return null; }
    }

    const PICKER_OPTIONS = {
        mediaType: "photo", videoQuality: "high", quality: 1, maxWidth: 160, maxHeight: 160,
        includeBase64: true, cameraType: "back", selectionLimit: 1, saveToPhotos: false,
        durationLimit: 0, includeExtra: false, presentationStyle: "pageSheet",
    };

    // Galerie: wird auf 160 px verkleinert, ideal für Badges
    function pickFromGallery() {
        return new Promise((resolve, reject) => {
            const picker = nativeModule("ImagePickerManager");
            if (!picker || typeof picker.launchImageLibrary !== "function") {
                return reject(new Error("Galerie nicht verfügbar – nimm „Datei“ oder einen Link"));
            }
            picker.launchImageLibrary(PICKER_OPTIONS, res => {
                if (res && res.didCancel) return resolve(null);
                const asset = res && res.assets ? res.assets[0] : null;
                if ((res && res.errorCode) || !asset || !asset.base64) {
                    return reject(new Error((res && res.errorMessage) || "Bild konnte nicht geladen werden"));
                }
                resolve("data:" + (asset.type || "image/png") + ";base64," + asset.base64);
            });
        });
    }

    function mimeFor(name, type) {
        if (type && /^image\//i.test(type)) return type;
        const ext = String(name || "").toLowerCase().split(".").pop();
        return ({ png: "image/png", gif: "image/gif", webp: "image/webp", jpg: "image/jpeg", jpeg: "image/jpeg" })[ext] || "image/png";
    }

    // Datei: Originalbild (PNG, GIF, WebP …), ohne Verkleinern
    function pickFromFiles() {
        const dp = metro.findByProps("pick", "keepLocalCopy", "saveDocuments");
        if (!dp || typeof dp.pick !== "function") return Promise.reject(new Error("Dateiauswahl nicht verfügbar"));
        const types = [(dp.types && dp.types.images) || "image/*"];
        return Promise.resolve(dp.pick({ allowMultiSelection: false, type: types })).then(list => {
            const file = Array.isArray(list) ? list[0] : list;
            if (!file || typeof file.uri !== "string") return null;
            if (typeof file.size === "number" && file.size > MAX_FILE_BYTES) throw new Error("Datei zu groß (max. 1 MB)");
            const mime = mimeFor(file.name, file.type);
            return fetch(file.uri).then(r => r.blob()).then(blob => new Promise((resolve, reject) => {
                const reader = new FileReader();
                reader.onload = () => {
                    const out = String(reader.result || "");
                    if (out.length > MAX_FILE_BYTES * 1.4) return reject(new Error("Datei zu groß (max. 1 MB)"));
                    resolve(out.replace(/^data:[^;,]*/, "data:" + mime));
                };
                reader.onerror = () => reject(new Error("Datei konnte nicht gelesen werden"));
                reader.readAsDataURL(blob);
            }));
        }, e => {
            const code = e && e.code;
            if (code === "OPERATION_CANCELED" || code === "DOCUMENT_PICKER_CANCELED" || (dp.errorCodes && code === dp.errorCodes.OPERATION_CANCELED)) return null;
            throw e;
        });
    }

    // ---------------- Vorlagen ----------------

    const CDN = "https://cdn.discordapp.com/badge-icons/";
    const TEMPLATES = [
        { name: "Discord Staff", icon: CDN + "5e74e9b61934fc1f67c65515d1f7e60d.png" },
        { name: "Partner", icon: CDN + "3f9748e53446a137a052f3454e2de41e.png" },
        { name: "Mod-Alumni", icon: CDN + "fee1624003e2fee35cb398e125dc479b.png" },
        { name: "HypeSquad Events", icon: CDN + "bf01d1073931f921909045f3a39fd264.png" },
        { name: "Bravery", icon: CDN + "8a88d63823d8a71cd5e390baa45efa02.png" },
        { name: "Brilliance", icon: CDN + "011940fd013da3f7fb926e4a1cd2e618.png" },
        { name: "Balance", icon: CDN + "3aa41de486fa12454c3761e8e223442e.png" },
        { name: "Early Supporter", icon: CDN + "7060786766c9c840eb3019e725d2b358.png" },
        { name: "Bug Hunter Gold", icon: CDN + "848f79194d4be5ff5f81505cbd0ce1e6.png" },
        { name: "Bug Hunter", icon: CDN + "2717692c7dca7289b35297368a940dd0.png" },
        { name: "Bot-Entwickler", icon: CDN + "6df5892e0f35b051f8b61eace34f4967.png" },
        { name: "Active Developer", icon: CDN + "6bdc42827a38498929a4920da12695d9.png" },
        { name: "Quest", icon: CDN + "7d9ae358c8c5e118768335dbe68b4fb8.png" },
        { name: "Nitro", icon: CDN + "2ba85e8026a8614b640c2837bcdfe21b.png" },
        { name: "Nitro Gold", icon: CDN + "2895086c18d5531d499862e41d1155a6.png" },
        { name: "Nitro Diamond", icon: CDN + "0d61871f72bb9a33a7ae568c1fb4f20a.png" },
        { name: "Nitro Opal", icon: CDN + "5b154df19c53dce2af92c9b61e6be5e2.png" },
        { name: "Alter Name", icon: CDN + "6de6d34650760ba5551a79732e98ed60.png" },
    ];

    // ---------------- Import / Export ----------------

    function exportJson() {
        return JSON.stringify({
            format: "s1paq-custom-badges",
            version: 1,
            exported: new Date().toISOString(),
            badges: BADGES.map(b => ({ name: b.name, image: b.image, enabled: b.enabled, users: b.users })),
        });
    }

    function importJson(text) {
        let data;
        try { data = JSON.parse(String(text || "").trim()); } catch (e) { throw new Error("Das ist kein gültiger Badge-Code"); }
        const list = Array.isArray(data) ? data : (data && Array.isArray(data.badges) ? data.badges : (data && data.name ? [data] : null));
        if (!list) throw new Error("Keine Badges im Code gefunden");
        let added = 0;
        list.forEach(raw => {
            if (!raw || !isImage(raw.image)) return;
            BADGES.push(normalizeBadge(Object.assign({}, raw, { id: newId(), created: Date.now() })));
            added++;
        });
        if (!added) throw new Error("Keine gültigen Badges im Code gefunden");
        save();
        return added;
    }

    function shareText(title, text) {
        try {
            return Promise.resolve(RN.Share.share({ title: title, message: text }));
        } catch (e) {
            return Promise.reject(e);
        }
    }

    function copy(text, label) {
        try {
            common.clipboard.setString(text);
            toast((label || "Kopiert") + " ✓");
        } catch (e) { toast("Kopieren fehlgeschlagen"); }
    }

    function readClipboard() {
        try {
            const cb = common.clipboard;
            if (!cb || typeof cb.getString !== "function") return Promise.reject(new Error("Zwischenablage nicht lesbar"));
            return Promise.resolve(cb.getString());
        } catch (e) { return Promise.reject(e); }
    }

    // ---------------- UI-Bausteine ----------------

    function useUpdates() {
        const st = React.useState(0);
        React.useEffect(() => onChange(() => st[1](x => x + 1)), []);
    }

    function Card(props) {
        return h(View, { style: [{ backgroundColor: C.card, borderRadius: 16, padding: 14, marginBottom: 12, borderWidth: 1, borderColor: C.line }, props.style] }, props.children);
    }

    function Title(props) {
        return h(Text, { style: { color: C.faint, fontSize: 12, fontWeight: "800", letterSpacing: 0.8, marginTop: 8, marginBottom: 8, marginLeft: 4 } }, String(props.children).toUpperCase());
    }

    function Btn(props) {
        const kinds = {
            primary: { bg: C.brand, pressed: C.brandDark, fg: "#fff" },
            secondary: { bg: "#4e5058", pressed: "#43454b", fg: "#fff" },
            danger: { bg: C.red, pressed: "#a12828", fg: "#fff" },
            ghost: { bg: "transparent", pressed: "#ffffff14", fg: C.text },
            success: { bg: C.green, pressed: "#1a8247", fg: "#fff" },
        };
        const k = kinds[props.kind || "secondary"];
        return h(Pressable, {
            onPress: props.disabled ? undefined : props.onPress,
            style: p => [{
                backgroundColor: p.pressed ? k.pressed : k.bg,
                borderRadius: props.small ? 8 : 12,
                paddingVertical: props.small ? 7 : 12,
                paddingHorizontal: props.small ? 10 : 14,
                alignItems: "center", justifyContent: "center",
                opacity: props.disabled ? 0.45 : 1,
                flexGrow: props.grow ? 1 : 0, flexBasis: props.grow ? 0 : "auto",
            }, props.style],
        }, h(Text, { style: { color: k.fg, fontWeight: "700", fontSize: props.small ? 13 : 15 } }, props.label));
    }

    function SwitchRow(props) {
        return h(View, { style: { flexDirection: "row", alignItems: "center", paddingVertical: 10, borderTopWidth: props.first ? 0 : 1, borderTopColor: C.line } },
            h(View, { style: { flex: 1, paddingRight: 12 } },
                h(Text, { style: { color: C.text, fontSize: 15, fontWeight: "600" } }, props.label),
                props.sub ? h(Text, { style: { color: C.muted, fontSize: 12, marginTop: 2 } }, props.sub) : null),
            h(Switch, {
                value: !!props.value,
                onValueChange: props.onChange,
                trackColor: { false: "#4e5058", true: C.brand },
                thumbColor: "#ffffff",
            }));
    }

    function Segmented(props) {
        return h(View, { style: { flexDirection: "row", backgroundColor: C.bg, borderRadius: 10, padding: 3, marginTop: 6 } },
            props.options.map(o => h(Pressable, {
                key: o.value,
                onPress: () => props.onChange(o.value),
                style: { flex: 1, paddingVertical: 8, borderRadius: 8, alignItems: "center", backgroundColor: props.value === o.value ? C.brand : "transparent" },
            }, h(Text, { style: { color: props.value === o.value ? "#fff" : C.muted, fontWeight: "700", fontSize: 13 } }, o.label))));
    }

    function BadgeImage(props) {
        const size = props.size || 32;
        if (!props.uri) {
            return h(View, { style: { width: size, height: size, borderRadius: size / 4, borderWidth: 2, borderStyle: "dashed", borderColor: C.faint, alignItems: "center", justifyContent: "center" } },
                h(Text, { style: { color: C.faint, fontSize: size / 2.6 } }, "?"));
        }
        return h(Image, { source: { uri: props.uri }, resizeMode: "contain", style: { width: size, height: size } });
    }

    function Avatar(props) {
        const size = props.size || 22;
        const src = userAvatar(props.id);
        if (src) return h(Image, { source: src, style: { width: size, height: size, borderRadius: size / 2 } });
        return h(View, { style: { width: size, height: size, borderRadius: size / 2, backgroundColor: C.brand, alignItems: "center", justifyContent: "center" } },
            h(Text, { style: { color: "#fff", fontSize: size / 2, fontWeight: "800" } }, userName(props.id).slice(0, 1).toUpperCase()));
    }

    // Nachbau der Badge-Leiste aus dem Discord-Profil
    function BadgeStrip(props) {
        const list = props.badges || [];
        if (!list.length) return h(Text, { style: { color: C.faint, fontSize: 13 } }, props.empty || "Noch keine Badges");
        return h(View, { style: { flexDirection: "row", flexWrap: "wrap", alignSelf: "flex-start", backgroundColor: C.bg, borderRadius: 10, paddingVertical: 5, paddingHorizontal: 6 } },
            list.map(b => h(Pressable, {
                key: b.id,
                onPress: () => toast(b.name),
                style: { padding: 3 },
            }, h(BadgeImage, { uri: b.image, size: props.size || 22 }))));
    }

    function Pill(props) {
        return h(View, { style: { backgroundColor: props.color || C.gold, borderRadius: 6, paddingHorizontal: 6, paddingVertical: 2, marginLeft: 8 } },
            h(Text, { style: { color: "#000", fontSize: 10, fontWeight: "900", letterSpacing: 0.5 } }, props.children));
    }

    function Input(props) {
        return h(TextInput, Object.assign({
            placeholderTextColor: C.faint,
            autoCorrect: false,
            style: [{ backgroundColor: C.bg, color: C.text, borderRadius: 10, paddingHorizontal: 12, paddingVertical: 10, fontSize: 15, borderWidth: 1, borderColor: C.line }, props.style],
        }, props));
    }

    function confirm(title, text, ok, onOk) {
        vd.ui.alerts.showConfirmationAlert({
            title: title, content: text, confirmText: ok, cancelText: "Abbrechen",
            confirmColor: "red", onConfirm: onOk,
        });
    }

    // ---------------- Badge-Menü für einen Nutzer (🏅 / /badges) ----------------

    function AssignList(props) {
        useUpdates();
        const userId = props.userId;
        const me = myId();
        if (!BADGES.length) {
            return h(Text, { style: { color: C.muted, fontSize: 14 } }, "Du hast noch keine Badges. Erstelle zuerst eins unter Endcord → Plugins → Custom Badges (Beta).");
        }
        return h(View, null,
            h(Text, { style: { color: C.muted, fontSize: 13, marginBottom: 8 } }, "Antippen = Badge vergeben / entfernen"),
            BADGES.map(b => {
                const on = badgeHasUser(b, userId, me);
                return h(Pressable, {
                    key: b.id,
                    onPress: () => {
                        const isMe = userId === me;
                        if (on) {
                            b.users = b.users.filter(u => u !== userId && !(isMe && u === "me"));
                        } else {
                            b.users.push(isMe ? "me" : userId);
                        }
                        save();
                    },
                    style: p => ({
                        flexDirection: "row", alignItems: "center", padding: 10, marginBottom: 6, borderRadius: 12,
                        backgroundColor: p.pressed ? "#ffffff14" : (on ? "#5865f233" : "#00000022"),
                        borderWidth: 1, borderColor: on ? C.brand : "transparent",
                    }),
                },
                    h(BadgeImage, { uri: b.image, size: 28 }),
                    h(View, { style: { flex: 1, marginLeft: 10 } },
                        h(Text, { style: { color: C.text, fontWeight: "700", fontSize: 15 } }, b.name),
                        b.enabled ? null : h(Text, { style: { color: C.faint, fontSize: 12 } }, "ausgeschaltet")),
                    h(Text, { style: { fontSize: 18 } }, on ? "✅" : "⬜"));
            }));
    }

    function openAssignMenu(userId) {
        if (!userId) return toast("Nutzer nicht gefunden");
        vd.ui.alerts.showConfirmationAlert({
            title: REACT_EMOJI + " Badges für " + (userId === myId() ? "dich" : userName(userId)),
            content: h(AssignList, { userId: String(userId) }),
            confirmText: "Fertig",
            onConfirm: () => { },
        });
    }

    // ---------------- Editor ----------------

    function Editor(props) {
        const st = React.useState(clone(props.draft));
        const draft = st[0], setDraft = st[1];
        const ui = React.useState("");
        const userText = ui[0], setUserText = ui[1];
        const ut = React.useState(isImage(props.draft.image) && !/^data:/.test(props.draft.image) ? props.draft.image : "");
        const urlText = ut[0], setUrlText = ut[1];
        const bs = React.useState(false);
        const busy = bs[0], setBusy = bs[1];
        const isNew = !BADGES.some(b => b.id === draft.id);

        function set(patch) { setDraft(d => Object.assign({}, d, patch)); }

        function pick(fn) {
            setBusy(true);
            fn().then(uri => {
                setBusy(false);
                if (uri) { set({ image: uri }); setUrlText(""); toast("Bild übernommen ✓"); }
            }, e => { setBusy(false); toast(errText(e)); });
        }

        function addUser(value) {
            const id = parseUserInput(value);
            if (!id) return toast("Gib eine User-ID (17–20 Ziffern), @Erwähnung oder „ich“ ein");
            const me = myId();
            const norm = id === me ? "me" : id;
            if (draft.users.indexOf(norm) !== -1) return toast("Ist schon drin");
            set({ users: draft.users.concat([norm]) });
            setUserText("");
        }

        function doSave() {
            const name = String(draft.name || "").trim();
            if (!name) return toast("Gib dem Badge einen Namen");
            if (!isImage(draft.image)) return toast("Wähl ein Bild aus oder füg einen https-Link ein");
            const b = normalizeBadge(Object.assign({}, draft, { name: name }));
            const i = BADGES.findIndex(x => x.id === b.id);
            if (i === -1) BADGES.push(b); else BADGES[i] = b;
            save();
            toast(isNew ? "Badge erstellt 🏅" : "Gespeichert ✓");
            props.onClose();
        }

        const hasMe = draft.users.indexOf("me") !== -1;
        const previewBadge = { id: draft.id, name: draft.name || "Badge", image: draft.image };

        return h(View, null,
            h(View, { style: { flexDirection: "row", alignItems: "center", marginBottom: 12 } },
                h(Btn, { kind: "ghost", small: true, label: "← Zurück", onPress: props.onClose }),
                h(Text, { style: { color: C.text, fontSize: 18, fontWeight: "800", marginLeft: 6 } }, isNew ? "Neues Badge" : "Badge bearbeiten")),

            // Vorschau
            h(Card, { style: { alignItems: "center", paddingVertical: 20 } },
                h(View, { style: { width: 96, height: 96, borderRadius: 24, backgroundColor: C.bg, alignItems: "center", justifyContent: "center", borderWidth: 1, borderColor: C.line } },
                    h(BadgeImage, { uri: draft.image, size: 64 })),
                h(Text, { style: { color: C.text, fontSize: 17, fontWeight: "800", marginTop: 10 } }, draft.name || "Badge-Name"),
                h(View, { style: { flexDirection: "row", alignItems: "center", marginTop: 14, backgroundColor: C.card2, borderRadius: 12, padding: 10, alignSelf: "stretch" } },
                    h(Avatar, { id: "me", size: 36 }),
                    h(View, { style: { marginLeft: 10, flex: 1 } },
                        h(Text, { style: { color: C.text, fontWeight: "700" } }, userName(myId() || "me")),
                        h(View, { style: { marginTop: 5 } }, h(BadgeStrip, { badges: draft.image ? [previewBadge] : [], empty: "Bild fehlt noch", size: 20 }))))),

            h(Title, null, "Name (wird beim Antippen angezeigt)"),
            h(Card, null,
                h(Input, { value: draft.name, placeholder: "z. B. GhostLabs Owner", maxLength: MAX_NAME, onChangeText: t => set({ name: t }) }),
                h(Text, { style: { color: C.faint, fontSize: 11, marginTop: 6, textAlign: "right" } }, (draft.name || "").length + "/" + MAX_NAME)),

            h(Title, null, "Bild"),
            h(Card, null,
                h(View, { style: { flexDirection: "row", gap: 8 } },
                    h(Btn, { kind: "primary", grow: true, label: busy ? "Lädt …" : "🖼️ Galerie", disabled: busy, onPress: () => pick(pickFromGallery) }),
                    h(Btn, { kind: "secondary", grow: true, label: "📁 Datei", disabled: busy, onPress: () => pick(pickFromFiles) })),
                h(Text, { style: { color: C.muted, fontSize: 12, marginTop: 10, marginBottom: 6 } }, "…oder Bild-Link (https):"),
                h(View, { style: { flexDirection: "row", gap: 8, alignItems: "center" } },
                    h(Input, { style: { flex: 1 }, value: urlText, placeholder: "https://…/badge.png", autoCapitalize: "none", keyboardType: "url", onChangeText: setUrlText }),
                    h(Btn, {
                        kind: "secondary", small: true, label: "OK",
                        onPress: () => {
                            const u = urlText.trim();
                            if (!/^https:\/\/\S+$/i.test(u)) return toast("Der Link muss mit https:// anfangen");
                            set({ image: u }); toast("Link übernommen ✓");
                        },
                    })),
                draft.image ? h(Btn, { kind: "ghost", small: true, style: { marginTop: 8, alignSelf: "flex-start" }, label: "🗑️ Bild entfernen", onPress: () => { set({ image: "" }); setUrlText(""); } }) : null,
                h(Text, { style: { color: C.faint, fontSize: 11, marginTop: 8 } }, "Tipp: Quadratische PNGs mit transparentem Hintergrund sehen am besten aus. Galerie-Bilder werden auf 160 px verkleinert, „Datei“ nimmt das Original (max. 1 MB, GIF-Animation ist Beta).")),

            h(Title, null, "Wer bekommt das Badge? (" + draft.users.length + ")"),
            h(Card, null,
                h(View, { style: { flexDirection: "row", flexWrap: "wrap", gap: 8 } },
                    draft.users.length ? draft.users.map(u => h(View, {
                        key: u,
                        style: { flexDirection: "row", alignItems: "center", backgroundColor: C.bg, borderRadius: 20, paddingLeft: 4, paddingRight: 4, paddingVertical: 4 },
                    },
                        h(Avatar, { id: u, size: 24 }),
                        h(Pressable, { onPress: () => copy(u === "me" ? myId() : u, "User-ID kopiert") },
                            h(Text, { style: { color: C.text, marginHorizontal: 8, fontWeight: "600" } }, userName(u))),
                        h(Pressable, {
                            onPress: () => set({ users: draft.users.filter(x => x !== u) }),
                            style: { width: 22, height: 22, borderRadius: 11, backgroundColor: "#4e5058", alignItems: "center", justifyContent: "center" },
                        }, h(Text, { style: { color: "#fff", fontWeight: "900", fontSize: 12 } }, "✕"))))
                        : h(Text, { style: { color: C.faint } }, "Noch niemand – dann sieht es auch keiner.")),
                h(View, { style: { flexDirection: "row", gap: 8, marginTop: 12, alignItems: "center" } },
                    h(Input, { style: { flex: 1 }, value: userText, placeholder: "User-ID oder <@ID>", keyboardType: "default", autoCapitalize: "none", onChangeText: setUserText, onSubmitEditing: () => addUser(userText) }),
                    h(Btn, { kind: "primary", small: true, label: "＋", onPress: () => addUser(userText) })),
                hasMe ? null : h(Btn, { kind: "ghost", small: true, style: { marginTop: 8, alignSelf: "flex-start" }, label: "＋ Mich selbst hinzufügen", onPress: () => set({ users: draft.users.concat(["me"]) }) }),
                h(Text, { style: { color: C.faint, fontSize: 11, marginTop: 8 } }, "Schneller geht's im Chat: Reagier mit 🏅 auf eine Nachricht oder schreib /badges.")),

            h(Card, null,
                h(SwitchRow, { first: true, label: "Badge aktiv", sub: "Ausgeschaltet bleibt es gespeichert, wird aber nicht angezeigt", value: draft.enabled, onChange: v => set({ enabled: v }) })),

            h(View, { style: { flexDirection: "row", gap: 8, marginTop: 4 } },
                h(Btn, { kind: "success", grow: true, label: isNew ? "🏅 Badge erstellen" : "💾 Speichern", onPress: doSave }),
                h(Btn, { kind: "secondary", label: "Abbrechen", onPress: props.onClose })),
            isNew ? null : h(Btn, {
                kind: "danger", style: { marginTop: 8 }, label: "🗑️ Badge löschen",
                onPress: () => confirm("Badge löschen?", "„" + draft.name + "“ wird bei allen entfernt.", "Löschen", () => {
                    BADGES = BADGES.filter(b => b.id !== draft.id);
                    save();
                    toast("Gelöscht");
                    props.onClose();
                }),
            }));
    }

    // ---------------- Vorlagen-Ansicht ----------------

    function Templates(props) {
        return h(View, null,
            h(View, { style: { flexDirection: "row", alignItems: "center", marginBottom: 12 } },
                h(Btn, { kind: "ghost", small: true, label: "← Zurück", onPress: props.onClose }),
                h(Text, { style: { color: C.text, fontSize: 18, fontWeight: "800", marginLeft: 6 } }, "✨ Vorlagen")),
            h(Text, { style: { color: C.muted, fontSize: 13, marginBottom: 12, marginLeft: 4 } }, "Antippen, Namen anpassen, speichern. Bild und Name kannst du danach frei ändern."),
            h(View, { style: { flexDirection: "row", flexWrap: "wrap", justifyContent: "space-between" } },
                TEMPLATES.map(t => h(Pressable, {
                    key: t.name,
                    onPress: () => props.onPick(t),
                    style: p => ({
                        width: "31.5%", backgroundColor: p.pressed ? C.card2 : C.card, borderRadius: 14, paddingVertical: 14, paddingHorizontal: 6,
                        marginBottom: 10, alignItems: "center", borderWidth: 1, borderColor: C.line,
                    }),
                },
                    h(BadgeImage, { uri: t.icon, size: 34 }),
                    h(Text, { numberOfLines: 2, style: { color: C.text, fontSize: 12, fontWeight: "600", marginTop: 8, textAlign: "center" } }, t.name)))));
    }

    // ---------------- Badge-Karte in der Liste ----------------

    function BadgeCard(props) {
        const b = props.badge;
        const others = b.users.filter(u => u !== "me").length;
        const who = (b.users.indexOf("me") !== -1 ? "Ich" + (others ? " + " : "") : "") + (others ? others + (others === 1 ? " Nutzer" : " Nutzer") : "");
        return h(Card, { style: { opacity: b.enabled ? 1 : 0.6 } },
            h(View, { style: { flexDirection: "row", alignItems: "center" } },
                h(Pressable, { onPress: props.onEdit, style: { width: 52, height: 52, borderRadius: 14, backgroundColor: C.bg, alignItems: "center", justifyContent: "center" } },
                    h(BadgeImage, { uri: b.image, size: 34 })),
                h(Pressable, { onPress: props.onEdit, style: { flex: 1, marginLeft: 12 } },
                    h(Text, { numberOfLines: 1, style: { color: C.text, fontSize: 16, fontWeight: "800" } }, b.name),
                    h(Text, { numberOfLines: 1, style: { color: C.muted, fontSize: 12, marginTop: 2 } }, "👤 " + (who || "niemand"))),
                h(Switch, {
                    value: b.enabled,
                    onValueChange: v => { b.enabled = v; save(); },
                    trackColor: { false: "#4e5058", true: C.brand }, thumbColor: "#fff",
                })),
            h(View, { style: { flexDirection: "row", gap: 6, marginTop: 12 } },
                h(Btn, { small: true, kind: "secondary", label: "▲", disabled: props.first, onPress: () => props.onMove(-1) }),
                h(Btn, { small: true, kind: "secondary", label: "▼", disabled: props.last, onPress: () => props.onMove(1) }),
                h(Btn, { small: true, kind: "primary", grow: true, label: "✏️ Bearbeiten", onPress: props.onEdit }),
                h(Btn, { small: true, kind: "secondary", label: "⧉", onPress: props.onDuplicate }),
                h(Btn, { small: true, kind: "secondary", label: "📤", onPress: props.onShare }),
                h(Btn, { small: true, kind: "danger", label: "🗑️", onPress: props.onDelete })));
    }

    // ---------------- Einstellungsseite ----------------

    function Home(props) {
        const it = React.useState("");
        const importText = it[0], setImportText = it[1];
        const me = myId();
        const mine = me ? badgesFor(me) : [];
        const people = {};
        BADGES.forEach(b => b.users.forEach(u => { people[u === "me" ? (me || "me") : u] = true; }));

        function setOpt(key, value) { OPTS[key] = value; save(); }

        function move(i, dir) {
            const j = i + dir;
            if (j < 0 || j >= BADGES.length) return;
            const tmp = BADGES[i]; BADGES[i] = BADGES[j]; BADGES[j] = tmp;
            save();
        }

        function doImport(text) {
            try {
                const n = importJson(text);
                setImportText("");
                toast(n + (n === 1 ? " Badge" : " Badges") + " importiert 🏅");
            } catch (e) { toast(errText(e)); }
        }

        const ordered = BADGES;

        return h(View, null,
            // Kopf
            h(Card, { style: { padding: 18, borderColor: C.brand } },
                h(View, { style: { flexDirection: "row", alignItems: "center" } },
                    h(View, { style: { width: 48, height: 48, borderRadius: 14, backgroundColor: C.brand, alignItems: "center", justifyContent: "center" } },
                        h(Text, { style: { fontSize: 26 } }, "🏅")),
                    h(View, { style: { marginLeft: 12, flex: 1 } },
                        h(View, { style: { flexDirection: "row", alignItems: "center" } },
                            h(Text, { style: { color: C.text, fontSize: 20, fontWeight: "900" } }, "Custom Badges"),
                            h(Pill, null, "BETA")),
                        h(Text, { style: { color: C.muted, fontSize: 12, marginTop: 2 } }, "Made by S1paQ · v" + VERSION))),
                h(View, { style: { flexDirection: "row", gap: 8, marginTop: 14 } },
                    [["Badges", BADGES.length], ["Aktiv", BADGES.filter(b => b.enabled).length], ["Nutzer", Object.keys(people).length]].map(s =>
                        h(View, { key: s[0], style: { flex: 1, backgroundColor: C.bg, borderRadius: 12, paddingVertical: 10, alignItems: "center" } },
                            h(Text, { style: { color: C.text, fontSize: 20, fontWeight: "900" } }, String(s[1])),
                            h(Text, { style: { color: C.faint, fontSize: 11, fontWeight: "700" } }, s[0])))),
                h(Text, { style: { color: C.muted, fontSize: 12, marginTop: 14, marginBottom: 6 } }, "So sieht dein Profil aus:"),
                h(BadgeStrip, { badges: OPTS.enabled ? mine : [], empty: OPTS.enabled ? "Du hast dir noch kein Badge gegeben" : "Plugin-Badges sind ausgeschaltet" })),

            h(View, { style: { flexDirection: "row", gap: 8, marginBottom: 12 } },
                h(Btn, { kind: "primary", grow: true, label: "➕ Neues Badge", onPress: () => props.onEdit({ id: newId(), name: "", image: "", enabled: true, users: ["me"], created: Date.now() }) }),
                h(Btn, { kind: "secondary", grow: true, label: "✨ Vorlagen", onPress: props.onTemplates })),

            h(Title, null, "Deine Badges (" + BADGES.length + ")"),
            ordered.length ? ordered.map((b, i) => h(BadgeCard, {
                key: b.id, badge: b, first: i === 0, last: i === ordered.length - 1,
                onEdit: () => props.onEdit(b),
                onMove: dir => move(i, dir),
                onDuplicate: () => {
                    const c = normalizeBadge(Object.assign({}, b, { id: newId(), name: (b.name + " (Kopie)").slice(0, MAX_NAME), created: Date.now() }));
                    BADGES.splice(i + 1, 0, c); save(); toast("Kopiert");
                },
                onShare: () => copy(JSON.stringify({ format: "s1paq-custom-badges", version: 1, badges: [{ name: b.name, image: b.image, enabled: true, users: [] }] }), "Badge-Code kopiert"),
                onDelete: () => confirm("Badge löschen?", "„" + b.name + "“ wird bei allen entfernt.", "Löschen", () => {
                    BADGES = BADGES.filter(x => x.id !== b.id); save(); toast("Gelöscht");
                }),
            })) : h(Card, { style: { alignItems: "center", paddingVertical: 26 } },
                h(Text, { style: { fontSize: 38 } }, "🏅"),
                h(Text, { style: { color: C.text, fontWeight: "800", fontSize: 16, marginTop: 8 } }, "Noch keine Badges"),
                h(Text, { style: { color: C.muted, fontSize: 13, marginTop: 4, textAlign: "center" } }, "Tipp auf „Neues Badge“, wähl ein Bild und gib ihm einen Namen.")),

            h(Title, null, "Einstellungen"),
            h(Card, null,
                h(SwitchRow, { first: true, label: "Custom Badges anzeigen", sub: "Hauptschalter für alle Badges", value: OPTS.enabled, onChange: v => setOpt("enabled", v) }),
                h(SwitchRow, { label: "🏅-Reaktion als Schnellmenü", sub: "Reagierst du mit 🏅, wird nichts gesetzt – stattdessen öffnet sich das Badge-Menü für den Verfasser", value: OPTS.reaction, onChange: v => setOpt("reaction", v) }),
                h(SwitchRow, { label: "Nur Custom Badges zeigen", sub: "Blendet Discords eigene Badges bei Leuten aus, die ein Custom Badge haben", value: OPTS.hideReal, onChange: v => setOpt("hideReal", v) }),
                h(View, { style: { borderTopWidth: 1, borderTopColor: C.line, paddingTop: 10 } },
                    h(Text, { style: { color: C.text, fontSize: 15, fontWeight: "600" } }, "Position im Profil"),
                    h(Segmented, {
                        value: OPTS.position, onChange: v => setOpt("position", v),
                        options: [{ label: "Vor Discord-Badges", value: "start" }, { label: "Danach", value: "end" }],
                    }))),

            h(Title, null, "Backup & Teilen"),
            h(Card, null,
                h(View, { style: { flexDirection: "row", gap: 8 } },
                    h(Btn, {
                        kind: "secondary", grow: true, label: "📤 Exportieren", disabled: !BADGES.length,
                        onPress: () => shareText("Custom Badges Backup", exportJson()).catch(() => copy(exportJson(), "Backup kopiert")),
                    }),
                    h(Btn, { kind: "secondary", grow: true, label: "📋 Kopieren", disabled: !BADGES.length, onPress: () => copy(exportJson(), "Backup kopiert") })),
                h(Text, { style: { color: C.muted, fontSize: 12, marginTop: 12, marginBottom: 6 } }, "Badge-Code oder Backup einfügen:"),
                h(Input, { value: importText, placeholder: "{\"format\":\"s1paq-custom-badges\", …}", multiline: true, autoCapitalize: "none", style: { minHeight: 70, textAlignVertical: "top" }, onChangeText: setImportText }),
                h(View, { style: { flexDirection: "row", gap: 8, marginTop: 8 } },
                    h(Btn, { kind: "primary", grow: true, label: "📥 Importieren", disabled: !importText.trim(), onPress: () => doImport(importText) }),
                    h(Btn, { kind: "secondary", grow: true, label: "📋 Aus Zwischenablage", onPress: () => readClipboard().then(doImport, e => toast(errText(e))) })),
                h(Text, { style: { color: C.faint, fontSize: 11, marginTop: 8 } }, "Importierte Badges werden zu deinen dazugelegt, nichts wird überschrieben.")),

            BADGES.length ? h(Btn, {
                kind: "danger", style: { marginTop: 4 }, label: "🧨 Alle Badges löschen",
                onPress: () => confirm("Alle Badges löschen?", "Alle " + BADGES.length + " Badges werden entfernt. Mach vorher ein Backup, wenn du sie behalten willst.", "Alles löschen", () => {
                    BADGES = []; save(); toast("Alle Badges gelöscht");
                }),
            }) : null,

            h(Text, { style: { color: C.faint, fontSize: 11, textAlign: "center", marginTop: 18, marginBottom: 30, lineHeight: 16 } },
                "Custom Badges (Beta) · Made by S1paQ\nDie Badges sind nur in deinem Endcord sichtbar. Tippe im Profil auf ein Badge, um den Namen zu sehen."));
    }

    function SettingsPage() {
        useUpdates();
        const vs = React.useState({ name: "home" });
        const view = vs[0], setView = vs[1];
        const home = () => setView({ name: "home" });

        let body;
        if (view.name === "edit") body = h(Editor, { key: view.draft.id, draft: view.draft, onClose: home });
        else if (view.name === "templates") body = h(Templates, {
            onClose: home,
            onPick: t => setView({ name: "edit", draft: { id: newId(), name: t.name, image: t.icon, enabled: true, users: ["me"], created: Date.now() } }),
        });
        else body = h(Home, { onEdit: b => setView({ name: "edit", draft: b }), onTemplates: () => setView({ name: "templates" }) });

        return h(ScrollView, {
            style: { flex: 1, backgroundColor: C.bg },
            contentContainerStyle: { padding: 14 },
            keyboardShouldPersistTaps: "handled",
        }, body);
    }

    // ---------------- Start / Stopp ----------------

    return {
        onLoad: function () {
            load();
            try {
                patchProfiles();
            } catch (e) {
                toast("Custom Badges: " + errText(e));
                vd.logger.error("Custom Badges: Profil-Patch fehlgeschlagen", e);
            }
            try { patchReaction(); } catch (e) { vd.logger.warn("Custom Badges: 🏅-Reaktion nicht verfügbar", e); }
            registerCommand();
            redrawProfiles();
        },
        onUnload: function () {
            unpatches.forEach(u => { try { u(); } catch (e) { } });
            unpatches = [];
            sources = {};
            badgeCache = {};
            redrawProfiles();
        },
        settings: SettingsPage,
    };
})()
