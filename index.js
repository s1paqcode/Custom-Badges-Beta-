(function () {
    "use strict";

    /*
     * Custom Badges (Beta)
     * Made by S1paQ
     *
     * Eigene Profil-Badges mit eigenem Bild für dich und andere Nutzer.
     * Die Badges erscheinen
     *   1. in der Badge-Leiste im Profil (useBadges / ProfileBadge),
     *   2. in „Deine Abzeichen“ und „Passe deine Abzeichen an“ (BadgeDirectoryStore).
     * Ausblenden und Sortieren im Discord-Panel wird lokal gespeichert; die IDs der
     * Custom Badges werden aus der Anfrage an Discord entfernt, damit das Speichern
     * dort nicht fehlschlägt.
     *
     * Verwaltung: Endcord > Plugins > Custom Badges (Beta) > Einstellungen
     */

    var VERSION = "1.1.0";

    var vd = vendetta;
    var metro = vd.metro;
    var common = metro.common;
    var React = common.React;
    var RN = common.ReactNative;
    var h = React.createElement;
    var View = RN.View, Text = RN.Text, Image = RN.Image, Pressable = RN.Pressable,
        ScrollView = RN.ScrollView, TextInput = RN.TextInput, Switch = RN.Switch;
    var patcher = vd.patcher;
    var S = vd.plugin.storage;
    var log = vd.logger;

    // ================================================================
    // Konstanten
    // ================================================================

    var ID_PREFIX = "s1paq_cb_";           // Profil-Badge-IDs
    var TYPE_BASE = 80000;                 // Badge-Typ-IDs im Discord-Panel (Discord: 1..~30, Endcord: 90000+)
    var TYPE_SPAN = 9000;
    var MAX_NAME = 64;
    var MAX_FILE_BYTES = 1024 * 1024;
    var QUICK_REACTION = "\uD83C\uDFC5";   // Medaille: öffnet das Schnellmenü
    var SNOWFLAKE = /^\d{15,21}$/;
    var EXPORT_FORMAT = "s1paq-custom-badges";
    var BADGE_ID_FILE = "../discord_common/js/shared/shared-constants/BadgeId.tsx";

    var C = {
        bg: "#1e1f22", card: "#2b2d31", card2: "#313338", line: "#3f4147",
        text: "#f2f3f5", muted: "#b5bac1", faint: "#80848e",
        brand: "#5865f2", brandDark: "#4752c4", gold: "#f0b232",
        green: "#23a55a", greenDark: "#1a8247", red: "#da373c", redDark: "#a12828",
        neutral: "#4e5058", neutralDark: "#43454b",
    };

    var DEFAULT_OPTS = {
        enabled: true,      // Hauptschalter
        position: "start",  // "start" = vor den Discord-Badges, "end" = danach
        hideReal: false,    // Discord-Badges bei Nutzern mit Custom Badges ausblenden
        reaction: true,     // Medaillen-Reaktion öffnet das Schnellmenü
        panel: true,        // in „Deine Abzeichen“ anzeigen
    };

    // ================================================================
    // Allgemeine Hilfsfunktionen
    // ================================================================

    function toast(text) {
        try { vd.ui.toasts.showToast(String(text)); } catch (e) { }
    }

    function errText(e) {
        return e && e.message ? e.message : String(e);
    }

    function clone(value) {
        return JSON.parse(JSON.stringify(value));
    }

    function newId() {
        return Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
    }

    function store(name) {
        try { return metro.findByStoreName(name) || null; } catch (e) { return null; }
    }

    function emit(name) {
        try {
            var s = store(name);
            if (s && typeof s.emitChange === "function") s.emitChange();
        } catch (e) { }
    }

    function myId() {
        try {
            var user = store("UserStore").getCurrentUser();
            return user ? String(user.id) : "";
        } catch (e) { return ""; }
    }

    function getUser(id) {
        try { return store("UserStore").getUser(id) || null; } catch (e) { return null; }
    }

    function userName(id) {
        if (id === "me") return "Ich";
        var user = getUser(id);
        if (!user) return "ID " + id;
        return user.globalName || user.global_name || user.username || "ID " + id;
    }

    function userAvatar(id) {
        var user = getUser(id === "me" ? myId() : id);
        if (!user || typeof user.getAvatarURL !== "function") return null;
        try {
            var url = user.getAvatarURL(undefined, 64, false);
            if (typeof url === "string") return { uri: url };
            if (url && typeof url.uri === "string") return url;
        } catch (e) { }
        return null;
    }

    function isImage(value) {
        return typeof value === "string" && (/^data:image\//i.test(value) || /^https:\/\/\S+$/i.test(value));
    }

    function parseUserInput(text) {
        var t = String(text || "").trim();
        if (!t) return null;
        if (/^(ich|me|mich)$/i.test(t)) return "me";
        var mention = t.match(/^<@!?(\d{15,21})>$/);
        if (mention) return mention[1];
        return SNOWFLAKE.test(t) ? t : null;
    }

    function assetId(name) {
        try {
            var id = vd.ui.assets.getAssetIDByName(name);
            return typeof id === "number" ? id : null;
        } catch (e) { return null; }
    }

    function plural(n, one, many) {
        return n + " " + (n === 1 ? one : many);
    }

    // ================================================================
    // Daten und Speicher
    // ================================================================

    var BADGES = [];
    var OPTS = clone(DEFAULT_OPTS);
    var LAYOUTS = {};   // pro Account: { order: number[], hidden: number[] }

    function normalizeBadge(raw) {
        var users = Array.isArray(raw.users) ? raw.users.map(String) : ["me"];
        var unique = [];
        users.forEach(function (u) {
            if ((u === "me" || SNOWFLAKE.test(u)) && unique.indexOf(u) === -1) unique.push(u);
        });
        return {
            id: String(raw.id).replace(/[^a-z0-9]/gi, "").toLowerCase() || newId(),
            name: String(raw.name || "Badge").trim().slice(0, MAX_NAME) || "Badge",
            image: isImage(raw.image) ? raw.image : "",
            enabled: raw.enabled !== false,
            users: unique,
            created: Number(raw.created) || Date.now(),
        };
    }

    function load() {
        var badges = [];
        try { badges = Array.isArray(S.badges) ? clone(S.badges) : []; } catch (e) { badges = []; }
        BADGES = badges.filter(function (b) { return b && typeof b === "object" && b.id; }).map(normalizeBadge);

        var opts = {};
        try { opts = S.opts && typeof S.opts === "object" ? clone(S.opts) : {}; } catch (e) { opts = {}; }
        OPTS = Object.assign(clone(DEFAULT_OPTS), opts);

        try { LAYOUTS = S.layouts && typeof S.layouts === "object" ? clone(S.layouts) : {}; } catch (e) { LAYOUTS = {}; }
    }

    var listeners = [];

    function subscribe(fn) {
        listeners.push(fn);
        return function () {
            var i = listeners.indexOf(fn);
            if (i !== -1) listeners.splice(i, 1);
        };
    }

    /** Speichert alles, aktualisiert Discord und alle offenen Ansichten */
    function save() {
        try {
            S.badges = clone(BADGES);
            S.opts = clone(OPTS);
            S.layouts = clone(LAYOUTS);
        } catch (e) {
            toast("Speichern fehlgeschlagen: " + errText(e));
            log.error("Custom Badges: Speichern fehlgeschlagen", e);
        }
        profileCache = {};
        registerBadgeTypes();
        redraw();
        listeners.slice().forEach(function (fn) { try { fn(); } catch (e) { } });
    }

    function redraw() {
        emit("UserStore");
        emit("UserProfileStore");
        emit("BadgeDirectoryStore");
    }

    function badgeHasUser(badge, userId, me) {
        if (badge.users.indexOf(userId) !== -1) return true;
        return !!me && userId === me && badge.users.indexOf("me") !== -1;
    }

    /** Alle aktiven Badges mit Bild, die ein Nutzer hat */
    function badgesFor(userId) {
        var me = myId();
        return BADGES.filter(function (b) { return b.enabled && b.image && badgeHasUser(b, userId, me); });
    }

    function layout() {
        var me = myId() || "default";
        if (!LAYOUTS[me]) LAYOUTS[me] = { order: [], hidden: [] };
        return LAYOUTS[me];
    }

    // ================================================================
    // Badge-Typen (Discord-Panel „Deine Abzeichen“)
    // ================================================================

    var typeIdCache = {};

    function typeIdOf(badgeId) {
        if (typeIdCache[badgeId] == null) {
            var hash = 0;
            for (var i = 0; i < badgeId.length; i++) hash = (hash * 31 + badgeId.charCodeAt(i)) >>> 0;
            typeIdCache[badgeId] = TYPE_BASE + hash % TYPE_SPAN;
        }
        return typeIdCache[badgeId];
    }

    function isOurTypeId(id) {
        return typeof id === "number" && id >= TYPE_BASE && id < TYPE_BASE + TYPE_SPAN;
    }

    function badgeByTypeId(typeId) {
        for (var i = 0; i < BADGES.length; i++) if (typeIdOf(BADGES[i].id) === typeId) return BADGES[i];
        return null;
    }

    var badgeTypesCache = null;

    /** Discords Badge-Typ-Enum (Name <-> ID), wird für Panel und Sortierung gebraucht */
    function badgeTypes() {
        if (badgeTypesCache) return badgeTypesCache;
        try {
            var modules = metro.modules || {};
            var keys = Object.keys(modules);
            for (var i = 0; i < keys.length; i++) {
                var m = modules[keys[i]];
                if (m && m.__filePath === BADGE_ID_FILE && m.publicModule && m.publicModule.exports && m.publicModule.exports.BadgeId) {
                    badgeTypesCache = m.publicModule.exports.BadgeId;
                    return badgeTypesCache;
                }
            }
        } catch (e) { }
        try {
            var found = metro.find(function (exp) {
                return exp && exp.BadgeId && typeof exp.BadgeId === "object" && typeof exp.BadgeId.STAFF === "number";
            });
            if (found) badgeTypesCache = found.BadgeId;
        } catch (e) { }
        return badgeTypesCache;
    }

    /** Trägt die Custom Badges in Discords Enum ein, damit Panel und Profil sie zuordnen können */
    function registerBadgeTypes() {
        var types = badgeTypes();
        if (!types) return;
        BADGES.forEach(function (b) {
            var typeId = typeIdOf(b.id);
            var name = (ID_PREFIX + b.id).toUpperCase();
            try {
                types[typeId] = name;
                types[name] = typeId;
            } catch (e) { }
        });
    }

    /** Sortiert nach der im Panel gespeicherten Reihenfolge; Unbekanntes bleibt an seinem Platz */
    function sortByLayout(items, typeIdFn) {
        var order = layout().order;
        if (!order || !order.length) return items;
        var rank = {};
        order.forEach(function (id, i) { rank[id] = i; });
        var ordered = items.filter(function (it) { return rank[typeIdFn(it)] != null; })
            .sort(function (a, b) { return rank[typeIdFn(a)] - rank[typeIdFn(b)]; });
        var next = 0;
        return items.map(function (it) { return rank[typeIdFn(it)] != null ? ordered[next++] : it; });
    }

    var catalogCache = {};

    function catalogEntry(badge, hidden) {
        var key = badge.id + "|" + hidden + "|" + badge.name + "|" + badge.image.length + "|" + badge.image.slice(-24);
        if (catalogCache[key]) return catalogCache[key];
        var entry = {
            badge_id: typeIdOf(badge.id),
            owned: true,
            hidden: hidden,
            name: badge.name,
            description: badge.name,
            simple_icon_url: badge.image,
            simple_icon_raster_url: badge.image,
            complex_icon_static_url: badge.image,
            tiers: [],
            current_tier: null,
            next_tier: null,
            requirements: [],
            progress: [],
            tier_obtained_at: {},
            obtained_at: null,
        };
        catalogCache[key] = entry;
        return entry;
    }

    /** Entfernt die IDs der Custom Badges aus einer Anfrage und merkt sich Reihenfolge/Ausblenden */
    function stripOurIds(body) {
        if (!body || typeof body !== "object") return false;
        var found = false;
        Object.keys(body).forEach(function (field) {
            var value = body[field];
            if (Array.isArray(value) && value.some(isOurTypeId)) {
                found = true;
                var l = layout();
                if (/hid/i.test(field)) l.hidden = value.filter(isOurTypeId);
                else l.order = value.slice();
                var rest = value.filter(function (v) { return !isOurTypeId(v); });
                if (rest.length) body[field] = rest;
                else delete body[field];
            } else if (value && typeof value === "object" && !Array.isArray(value)) {
                found = stripOurIds(value) || found;
            }
        });
        return found;
    }

    // ================================================================
    // Patches
    // ================================================================

    var unpatches = [];
    var sources = {};        // Profil-Badge-ID -> Bild
    var profileCache = {};

    function profileBadge(badge) {
        var id = ID_PREFIX + badge.id;
        var key = id + "|" + badge.name + "|" + badge.image.length + "|" + badge.image.slice(-24);
        if (profileCache[key]) return profileCache[key];
        sources[id] = badge.image;
        var obj = { id: id, description: badge.name, icon: "dummy", iconSrc: badge.image };
        profileCache[key] = obj;
        return obj;
    }

    function isOurProfileId(id) {
        return typeof id === "string" && id.indexOf(ID_PREFIX) === 0 && !!sources[id];
    }

    function profileTypeId(badge) {
        if (!badge || typeof badge.id !== "string") return undefined;
        if (badge.id.indexOf(ID_PREFIX) === 0) return typeIdOf(badge.id.slice(ID_PREFIX.length));
        var types = badgeTypes();
        var t = types ? types[badge.id.toUpperCase()] : undefined;
        return typeof t === "number" ? t : undefined;
    }

    /** Erweitert die Badge-Liste eines Profils */
    function extendProfile(userId, list) {
        if (!OPTS.enabled) return list;
        var own = String(userId) === myId();
        var hidden = own ? layout().hidden || [] : [];
        var mine = badgesFor(String(userId)).filter(function (b) { return hidden.indexOf(typeIdOf(b.id)) === -1; });
        if (!mine.length) return list;
        var extra = mine.map(profileBadge);
        var base = list;
        if (OPTS.hideReal) {
            // Badges anderer Mods (GlobalBadges, CustomProfile) bleiben, Discords eigene verschwinden
            base = list.filter(function (b) { return b && typeof b.id === "string" && /^(gb-|ec_)/.test(b.id); });
        }
        var result = OPTS.position === "end" ? base.concat(extra) : extra.concat(base);
        return own ? sortByLayout(result, profileTypeId) : result;
    }

    function withSource(props) {
        if (!props || !isOurProfileId(props.id)) return props;
        return Object.assign({}, props, { source: { uri: sources[props.id] } });
    }

    function patchProfile() {
        var useBadges = metro.findByName("useBadges", false);
        if (!useBadges || typeof useBadges.default !== "function") throw new Error("Discords Profil-Badges wurden nicht gefunden");

        unpatches.push(patcher.instead("default", useBadges, function (args, original) {
            var result = original.apply(this, args);
            var userId = args[0] && args[0].userId;
            if (!userId || !Array.isArray(result)) return result;
            try { return extendProfile(userId, result); } catch (e) { return result; }
        }));

        var badgeComponent = metro.findByName("ProfileBadge", false);
        if (badgeComponent && typeof badgeComponent.default === "function") {
            unpatches.push(patcher.before("default", badgeComponent, function (args) {
                args[0] = withSource(args[0]);
            }));
        } else {
            var runtime = metro.findByProps("jsx", "jsxs");
            var check = function (args) {
                var type = args[0];
                var name = typeof type === "function" ? type.name : type && type.type ? type.type.name : undefined;
                if (name === "ProfileBadge") args[1] = withSource(args[1]);
            };
            if (runtime) {
                unpatches.push(patcher.before("jsx", runtime, check));
                unpatches.push(patcher.before("jsxs", runtime, check));
            }
        }

        var ids = metro.findByProps("resolveProfileBadgeId");
        ["resolveProfileBadgeId", "toProfileBadgeLegacyId"].forEach(function (key) {
            if (ids && typeof ids[key] === "function") {
                unpatches.push(patcher.instead(key, ids, function (args, original) {
                    return isOurProfileId(args[0]) ? args[0] : original.apply(this, args);
                }));
            }
        });
    }

    function patchPanel() {
        var directory = store("BadgeDirectoryStore");
        if (!directory) {
            log.warn("Custom Badges: BadgeDirectoryStore nicht gefunden, Panel-Anzeige deaktiviert");
            return;
        }

        if (typeof directory.getBadges === "function") {
            unpatches.push(patcher.instead("getBadges", directory, function (args, original) {
                var real = original.apply(this, args);
                try {
                    var me = myId();
                    var target = args[0] == null ? me : String(args[0]);
                    if (!OPTS.enabled || !OPTS.panel || !me || target !== me || !Array.isArray(real)) return real;
                    var mine = BADGES.filter(function (b) { return b.enabled && b.image && badgeHasUser(b, me, me); });
                    if (!mine.length) return real;
                    var hidden = layout().hidden || [];
                    var entries = mine.map(function (b) { return catalogEntry(b, hidden.indexOf(typeIdOf(b.id)) !== -1); });
                    var combined = OPTS.position === "end" ? real.concat(entries) : entries.concat(real);
                    return sortByLayout(combined, function (e) { return e && e.badge_id; });
                } catch (e) {
                    return real;
                }
            }));
        }

        if (typeof directory.getBadgeById === "function") {
            unpatches.push(patcher.instead("getBadgeById", directory, function (args, original) {
                var typeId = args[0];
                var me = myId();
                if (isOurTypeId(typeId) && (args[1] == null || String(args[1]) === me)) {
                    var badge = badgeByTypeId(typeId);
                    if (badge && badge.image) return catalogEntry(badge, (layout().hidden || []).indexOf(typeId) !== -1);
                }
                return original.apply(this, args);
            }));
        }

        // Speichern im Panel: unsere IDs dürfen nicht an Discord gehen
        var http = metro.findByProps("getAPIBaseURL", "get");
        ["patch", "put", "post"].forEach(function (method) {
            if (!http || typeof http[method] !== "function") return;
            unpatches.push(patcher.instead(method, http, function (args, original) {
                var req = args[0];
                try {
                    if (BADGES.length && req && typeof req === "object" && req.body && typeof req.body === "object" && stripOurIds(req.body)) {
                        save();
                        if (/badge/i.test(String(req.url)) && !Object.keys(req.body).length) {
                            return Promise.resolve({ ok: true, status: 200, body: {}, headers: {} });
                        }
                    }
                } catch (e) {
                    log.error("Custom Badges: Panel-Speichern konnte nicht gefiltert werden", e);
                }
                return original.apply(this, args);
            }));
        });
    }

    function patchReaction() {
        var actions = metro.findByProps("addReaction", "removeReaction");
        if (!actions || typeof actions.addReaction !== "function") return;
        unpatches.push(patcher.instead("addReaction", actions, function (args, original) {
            var emoji = args[2];
            if (OPTS.reaction && emoji && !emoji.id && emoji.name === QUICK_REACTION) {
                var author = null;
                try {
                    var message = store("MessageStore").getMessage(args[0], args[1]);
                    author = message && message.author ? String(message.author.id) : null;
                } catch (e) { }
                if (author) {
                    setTimeout(function () { openAssignMenu(author); }, 50);
                    return Promise.resolve();
                }
            }
            return original.apply(this, args);
        }));
    }

    function registerCommand() {
        try {
            var description = "Custom Badges für einen Nutzer vergeben oder entfernen";
            var off = vd.commands.registerCommand({
                name: "badges",
                displayName: "badges",
                description: description,
                displayDescription: description,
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
                    var option = (args || []).filter(function (a) { return a && a.name === "user"; })[0];
                    var target = option && option.value ? String(option.value) : myId();
                    setTimeout(function () { openAssignMenu(target); }, 50);
                },
            });
            if (typeof off === "function") unpatches.push(off);
        } catch (e) {
            log.warn("Custom Badges: /badges konnte nicht registriert werden", e);
        }
    }

    // ================================================================
    // Bildauswahl
    // ================================================================

    function nativeModule(name) {
        try {
            var registry = RN.TurboModuleRegistry;
            var module = registry && typeof registry.get === "function" ? registry.get(name) : null;
            if (module) return module;
        } catch (e) { }
        try { return RN.NativeModules ? RN.NativeModules[name] : null; } catch (e) { return null; }
    }

    var PICKER_OPTIONS = {
        mediaType: "photo", videoQuality: "high", quality: 1, maxWidth: 160, maxHeight: 160,
        includeBase64: true, cameraType: "back", selectionLimit: 1, saveToPhotos: false,
        durationLimit: 0, includeExtra: false, presentationStyle: "pageSheet",
    };

    /** Galerie: Bild wird auf 160 px verkleinert und als data:-Link gespeichert */
    function pickFromGallery() {
        return new Promise(function (resolve, reject) {
            var picker = nativeModule("ImagePickerManager");
            if (!picker || typeof picker.launchImageLibrary !== "function") {
                return reject(new Error("Galerie nicht verfügbar. Nutze „Datei“ oder einen Link."));
            }
            picker.launchImageLibrary(PICKER_OPTIONS, function (res) {
                if (res && res.didCancel) return resolve(null);
                var asset = res && res.assets ? res.assets[0] : null;
                if ((res && res.errorCode) || !asset || !asset.base64) {
                    return reject(new Error((res && res.errorMessage) || "Bild konnte nicht geladen werden"));
                }
                resolve("data:" + (asset.type || "image/png") + ";base64," + asset.base64);
            });
        });
    }

    function mimeFor(name, type) {
        if (type && /^image\//i.test(type)) return type;
        var ext = String(name || "").toLowerCase().split(".").pop();
        return { png: "image/png", gif: "image/gif", webp: "image/webp", jpg: "image/jpeg", jpeg: "image/jpeg" }[ext] || "image/png";
    }

    /** Datei: Originalbild (PNG, GIF, WebP, JPG) bis 1 MB */
    function pickFromFiles() {
        var picker = metro.findByProps("pick", "keepLocalCopy", "saveDocuments");
        if (!picker || typeof picker.pick !== "function") return Promise.reject(new Error("Dateiauswahl nicht verfügbar"));
        var types = [(picker.types && picker.types.images) || "image/*"];
        return Promise.resolve(picker.pick({ allowMultiSelection: false, type: types })).then(function (list) {
            var file = Array.isArray(list) ? list[0] : list;
            if (!file || typeof file.uri !== "string") return null;
            if (typeof file.size === "number" && file.size > MAX_FILE_BYTES) throw new Error("Datei zu groß (max. 1 MB)");
            var mime = mimeFor(file.name, file.type);
            return fetch(file.uri).then(function (r) { return r.blob(); }).then(function (blob) {
                return new Promise(function (resolve, reject) {
                    var reader = new FileReader();
                    reader.onload = function () {
                        var out = String(reader.result || "");
                        if (out.length > MAX_FILE_BYTES * 1.4) return reject(new Error("Datei zu groß (max. 1 MB)"));
                        resolve(out.replace(/^data:[^;,]*/, "data:" + mime));
                    };
                    reader.onerror = function () { reject(new Error("Datei konnte nicht gelesen werden")); };
                    reader.readAsDataURL(blob);
                });
            });
        }, function (e) {
            var code = e && e.code;
            var cancelled = code === "OPERATION_CANCELED" || code === "DOCUMENT_PICKER_CANCELED" ||
                (picker.errorCodes && code === picker.errorCodes.OPERATION_CANCELED);
            if (cancelled) return null;
            throw e;
        });
    }

    // ================================================================
    // Vorlagen
    // ================================================================

    var CDN = "https://cdn.discordapp.com/badge-icons/";
    var TEMPLATES = [
        ["Discord Staff", "5e74e9b61934fc1f67c65515d1f7e60d"],
        ["Partner", "3f9748e53446a137a052f3454e2de41e"],
        ["Moderator-Alumni", "fee1624003e2fee35cb398e125dc479b"],
        ["HypeSquad Events", "bf01d1073931f921909045f3a39fd264"],
        ["HypeSquad Bravery", "8a88d63823d8a71cd5e390baa45efa02"],
        ["HypeSquad Brilliance", "011940fd013da3f7fb926e4a1cd2e618"],
        ["HypeSquad Balance", "3aa41de486fa12454c3761e8e223442e"],
        ["Early Supporter", "7060786766c9c840eb3019e725d2b358"],
        ["Bug Hunter Gold", "848f79194d4be5ff5f81505cbd0ce1e6"],
        ["Bug Hunter", "2717692c7dca7289b35297368a940dd0"],
        ["Bot-Entwickler", "6df5892e0f35b051f8b61eace34f4967"],
        ["Active Developer", "6bdc42827a38498929a4920da12695d9"],
        ["Quest", "7d9ae358c8c5e118768335dbe68b4fb8"],
        ["Nitro", "2ba85e8026a8614b640c2837bcdfe21b"],
        ["Nitro Gold", "2895086c18d5531d499862e41d1155a6"],
        ["Nitro Diamond", "0d61871f72bb9a33a7ae568c1fb4f20a"],
        ["Nitro Opal", "5b154df19c53dce2af92c9b61e6be5e2"],
        ["Alter Name", "6de6d34650760ba5551a79732e98ed60"],
    ].map(function (t) { return { name: t[0], icon: CDN + t[1] + ".png" }; });

    // ================================================================
    // Import / Export
    // ================================================================

    function exportJson(list) {
        return JSON.stringify({
            format: EXPORT_FORMAT,
            version: 1,
            exported: new Date().toISOString(),
            badges: (list || BADGES).map(function (b) {
                return { name: b.name, image: b.image, enabled: b.enabled, users: b.users };
            }),
        });
    }

    function importJson(text) {
        var data;
        try { data = JSON.parse(String(text || "").trim()); } catch (e) { throw new Error("Ungültiger Badge-Code"); }
        var list = Array.isArray(data) ? data : data && Array.isArray(data.badges) ? data.badges : data && data.name ? [data] : null;
        if (!list) throw new Error("Im Code wurden keine Badges gefunden");
        var added = 0;
        list.forEach(function (raw) {
            if (!raw || !isImage(raw.image)) return;
            BADGES.push(normalizeBadge(Object.assign({}, raw, { id: newId(), created: Date.now() })));
            added++;
        });
        if (!added) throw new Error("Im Code wurden keine gültigen Badges gefunden");
        save();
        return added;
    }

    function shareText(title, text) {
        try { return Promise.resolve(RN.Share.share({ title: title, message: text })); } catch (e) { return Promise.reject(e); }
    }

    function copy(text, message) {
        try {
            common.clipboard.setString(text);
            toast(message || "In die Zwischenablage kopiert");
        } catch (e) {
            toast("Kopieren fehlgeschlagen");
        }
    }

    function readClipboard() {
        try {
            var clipboard = common.clipboard;
            if (!clipboard || typeof clipboard.getString !== "function") return Promise.reject(new Error("Zwischenablage nicht lesbar"));
            return Promise.resolve(clipboard.getString());
        } catch (e) { return Promise.reject(e); }
    }

    // ================================================================
    // UI-Komponenten
    // ================================================================

    function useUpdates() {
        var state = React.useState(0);
        React.useEffect(function () {
            return subscribe(function () { state[1](function (x) { return x + 1; }); });
        }, []);
    }

    function Icon(props) {
        var id = assetId(props.name);
        var size = props.size || 18;
        if (id == null) return props.fallback ? h(Text, { style: { color: props.color || C.text, fontSize: size * 0.9, fontWeight: "800" } }, props.fallback) : null;
        return h(Image, { source: id, style: { width: size, height: size, tintColor: props.color || C.text } });
    }

    function Card(props) {
        return h(View, {
            style: [{ backgroundColor: C.card, borderRadius: 16, padding: 14, marginBottom: 12, borderWidth: 1, borderColor: C.line }, props.style],
        }, props.children);
    }

    function SectionTitle(props) {
        return h(Text, {
            style: { color: C.faint, fontSize: 12, fontWeight: "800", letterSpacing: 0.8, marginTop: 8, marginBottom: 8, marginLeft: 4 },
        }, String(props.children).toUpperCase());
    }

    var BUTTON_KINDS = {
        primary: { bg: C.brand, pressed: C.brandDark, fg: "#ffffff" },
        secondary: { bg: C.neutral, pressed: C.neutralDark, fg: "#ffffff" },
        danger: { bg: C.red, pressed: C.redDark, fg: "#ffffff" },
        success: { bg: C.green, pressed: C.greenDark, fg: "#ffffff" },
        ghost: { bg: "transparent", pressed: "#ffffff14", fg: C.text },
    };

    function Button(props) {
        var kind = BUTTON_KINDS[props.kind || "secondary"];
        var small = !!props.small;
        return h(Pressable, {
            onPress: props.disabled ? undefined : props.onPress,
            accessibilityRole: "button",
            accessibilityLabel: props.label || props.a11y,
            style: function (state) {
                return [{
                    flexDirection: "row", alignItems: "center", justifyContent: "center",
                    backgroundColor: state.pressed ? kind.pressed : kind.bg,
                    borderRadius: small ? 8 : 12,
                    paddingVertical: small ? 8 : 12,
                    paddingHorizontal: small ? 10 : 14,
                    opacity: props.disabled ? 0.45 : 1,
                    flexGrow: props.grow ? 1 : 0, flexBasis: props.grow ? 0 : "auto",
                }, props.style];
            },
        },
            props.icon ? h(Icon, { name: props.icon, size: small ? 16 : 18, color: kind.fg, fallback: props.iconFallback }) : null,
            props.label ? h(Text, {
                style: { color: kind.fg, fontWeight: "700", fontSize: small ? 13 : 15, marginLeft: props.icon ? 6 : 0 },
            }, props.label) : null);
    }

    function SwitchRow(props) {
        return h(View, {
            style: { flexDirection: "row", alignItems: "center", paddingVertical: 10, borderTopWidth: props.first ? 0 : 1, borderTopColor: C.line },
        },
            h(View, { style: { flex: 1, paddingRight: 12 } },
                h(Text, { style: { color: C.text, fontSize: 15, fontWeight: "600" } }, props.label),
                props.sub ? h(Text, { style: { color: C.muted, fontSize: 12, marginTop: 2, lineHeight: 16 } }, props.sub) : null),
            h(Switch, {
                value: !!props.value,
                onValueChange: props.onChange,
                trackColor: { false: C.neutral, true: C.brand },
                thumbColor: "#ffffff",
            }));
    }

    function Segmented(props) {
        return h(View, { style: { flexDirection: "row", backgroundColor: C.bg, borderRadius: 10, padding: 3, marginTop: 8 } },
            props.options.map(function (o) {
                var active = props.value === o.value;
                return h(Pressable, {
                    key: o.value,
                    onPress: function () { props.onChange(o.value); },
                    style: { flex: 1, paddingVertical: 8, borderRadius: 8, alignItems: "center", backgroundColor: active ? C.brand : "transparent" },
                }, h(Text, { style: { color: active ? "#ffffff" : C.muted, fontWeight: "700", fontSize: 13 } }, o.label));
            }));
    }

    function BadgeImage(props) {
        var size = props.size || 32;
        if (!props.uri) {
            return h(View, {
                style: { width: size, height: size, borderRadius: size / 4, borderWidth: 2, borderStyle: "dashed", borderColor: C.faint, alignItems: "center", justifyContent: "center" },
            }, h(Icon, { name: "ImageIcon", size: size * 0.5, color: C.faint }));
        }
        return h(Image, { source: { uri: props.uri }, resizeMode: "contain", style: { width: size, height: size } });
    }

    function Avatar(props) {
        var size = props.size || 22;
        var source = userAvatar(props.id);
        if (source) return h(Image, { source: source, style: { width: size, height: size, borderRadius: size / 2 } });
        return h(View, {
            style: { width: size, height: size, borderRadius: size / 2, backgroundColor: C.brand, alignItems: "center", justifyContent: "center" },
        }, h(Text, { style: { color: "#ffffff", fontSize: size / 2, fontWeight: "800" } }, userName(props.id).slice(0, 1).toUpperCase()));
    }

    /** Nachbau der Badge-Leiste aus dem Profil */
    function BadgeStrip(props) {
        var list = props.badges || [];
        if (!list.length) return h(Text, { style: { color: C.faint, fontSize: 13 } }, props.empty || "Keine Badges");
        return h(View, {
            style: { flexDirection: "row", flexWrap: "wrap", alignSelf: "flex-start", backgroundColor: C.bg, borderRadius: 10, paddingVertical: 5, paddingHorizontal: 6 },
        }, list.map(function (b) {
            return h(Pressable, { key: b.id, onPress: function () { toast(b.name); }, style: { padding: 3 } },
                h(BadgeImage, { uri: b.image, size: props.size || 22 }));
        }));
    }

    function Tag(props) {
        return h(View, { style: { backgroundColor: props.color || C.gold, borderRadius: 6, paddingHorizontal: 6, paddingVertical: 2, marginLeft: 8 } },
            h(Text, { style: { color: "#000000", fontSize: 10, fontWeight: "900", letterSpacing: 0.6 } }, props.children));
    }

    function Input(props) {
        return h(TextInput, Object.assign({
            placeholderTextColor: C.faint,
            autoCorrect: false,
        }, props, {
            style: [{ backgroundColor: C.bg, color: C.text, borderRadius: 10, paddingHorizontal: 12, paddingVertical: 10, fontSize: 15, borderWidth: 1, borderColor: C.line }, props.style],
        }));
    }

    function Checkbox(props) {
        return h(View, {
            style: {
                width: 24, height: 24, borderRadius: 7, alignItems: "center", justifyContent: "center",
                backgroundColor: props.checked ? C.brand : "transparent", borderWidth: 2, borderColor: props.checked ? C.brand : C.faint,
            },
        }, props.checked ? h(Icon, { name: "CheckmarkLargeIcon", size: 14, color: "#ffffff", fallback: "\u2713" }) : null);
    }

    function PageHeader(props) {
        return h(View, { style: { flexDirection: "row", alignItems: "center", marginBottom: 12 } },
            h(Button, { kind: "ghost", small: true, icon: "ArrowSmallLeftIcon", iconFallback: "\u2190", label: "Zurück", onPress: props.onBack }),
            h(Text, { style: { color: C.text, fontSize: 18, fontWeight: "800", marginLeft: 6 } }, props.title));
    }

    function confirmDanger(title, text, confirmText, onConfirm) {
        vd.ui.alerts.showConfirmationAlert({
            title: title,
            content: text,
            confirmText: confirmText,
            cancelText: "Abbrechen",
            confirmColor: "red",
            onConfirm: onConfirm,
        });
    }

    // ================================================================
    // Schnellmenü (Medaillen-Reaktion und /badges)
    // ================================================================

    function AssignList(props) {
        useUpdates();
        var userId = props.userId;
        var me = myId();
        if (!BADGES.length) {
            return h(Text, { style: { color: C.muted, fontSize: 14, lineHeight: 20 } },
                "Es gibt noch keine Badges. Erstelle zuerst eins unter Endcord > Plugins > Custom Badges (Beta).");
        }
        return h(View, null,
            h(Text, { style: { color: C.muted, fontSize: 13, marginBottom: 10 } }, "Antippen, um ein Badge zu vergeben oder zu entfernen."),
            BADGES.map(function (b) {
                var on = badgeHasUser(b, userId, me);
                return h(Pressable, {
                    key: b.id,
                    onPress: function () {
                        var isMe = userId === me;
                        if (on) b.users = b.users.filter(function (u) { return u !== userId && !(isMe && u === "me"); });
                        else b.users.push(isMe ? "me" : userId);
                        save();
                    },
                    style: function (state) {
                        return {
                            flexDirection: "row", alignItems: "center", padding: 10, marginBottom: 6, borderRadius: 12,
                            backgroundColor: state.pressed ? "#ffffff14" : on ? "#5865f22e" : "#00000022",
                            borderWidth: 1, borderColor: on ? C.brand : "transparent",
                        };
                    },
                },
                    h(BadgeImage, { uri: b.image, size: 28 }),
                    h(View, { style: { flex: 1, marginLeft: 10 } },
                        h(Text, { style: { color: C.text, fontWeight: "700", fontSize: 15 } }, b.name),
                        b.enabled ? null : h(Text, { style: { color: C.faint, fontSize: 12 } }, "Deaktiviert")),
                    h(Checkbox, { checked: on }));
            }));
    }

    function openAssignMenu(userId) {
        if (!userId) return toast("Nutzer nicht gefunden");
        vd.ui.alerts.showConfirmationAlert({
            title: userId === myId() ? "Deine Custom Badges" : "Custom Badges für " + userName(userId),
            content: h(AssignList, { userId: String(userId) }),
            confirmText: "Fertig",
            onConfirm: function () { },
        });
    }

    // ================================================================
    // Editor
    // ================================================================

    function Editor(props) {
        var draftState = React.useState(clone(props.draft));
        var draft = draftState[0], setDraft = draftState[1];
        var userState = React.useState("");
        var userText = userState[0], setUserText = userState[1];
        var initialUrl = isImage(props.draft.image) && !/^data:/.test(props.draft.image) ? props.draft.image : "";
        var urlState = React.useState(initialUrl);
        var urlText = urlState[0], setUrlText = urlState[1];
        var busyState = React.useState(false);
        var busy = busyState[0], setBusy = busyState[1];
        var isNew = !BADGES.some(function (b) { return b.id === draft.id; });

        function update(patch) {
            setDraft(function (d) { return Object.assign({}, d, patch); });
        }

        function pick(fn) {
            setBusy(true);
            fn().then(function (uri) {
                setBusy(false);
                if (uri) {
                    update({ image: uri });
                    setUrlText("");
                    toast("Bild übernommen");
                }
            }, function (e) {
                setBusy(false);
                toast(errText(e));
            });
        }

        function applyUrl() {
            var url = urlText.trim();
            if (!/^https:\/\/\S+$/i.test(url)) return toast("Der Link muss mit https:// beginnen");
            update({ image: url });
            toast("Link übernommen");
        }

        function addUser(value) {
            var id = parseUserInput(value);
            if (!id) return toast("Bitte eine User-ID, eine Erwähnung oder „ich“ eingeben");
            var normalized = id === myId() ? "me" : id;
            if (draft.users.indexOf(normalized) !== -1) return toast("Dieser Nutzer ist bereits eingetragen");
            update({ users: draft.users.concat([normalized]) });
            setUserText("");
        }

        function submit() {
            var name = String(draft.name || "").trim();
            if (!name) return toast("Bitte gib dem Badge einen Namen");
            if (!isImage(draft.image)) return toast("Bitte wähle ein Bild oder gib einen https-Link ein");
            var badge = normalizeBadge(Object.assign({}, draft, { name: name }));
            var index = BADGES.findIndex(function (b) { return b.id === badge.id; });
            if (index === -1) BADGES.push(badge);
            else BADGES[index] = badge;
            save();
            toast(isNew ? "Badge erstellt" : "Änderungen gespeichert");
            props.onClose();
        }

        function remove() {
            confirmDanger("Badge löschen", "„" + draft.name + "“ wird bei allen Nutzern entfernt.", "Löschen", function () {
                BADGES = BADGES.filter(function (b) { return b.id !== draft.id; });
                save();
                toast("Badge gelöscht");
                props.onClose();
            });
        }

        var hasMe = draft.users.indexOf("me") !== -1;
        var preview = { id: draft.id, name: draft.name || "Badge", image: draft.image };

        return h(View, null,
            h(PageHeader, { title: isNew ? "Neues Badge" : "Badge bearbeiten", onBack: props.onClose }),

            h(Card, { style: { alignItems: "center", paddingVertical: 20 } },
                h(View, {
                    style: { width: 96, height: 96, borderRadius: 24, backgroundColor: C.bg, alignItems: "center", justifyContent: "center", borderWidth: 1, borderColor: C.line },
                }, h(BadgeImage, { uri: draft.image, size: 64 })),
                h(Text, { style: { color: C.text, fontSize: 17, fontWeight: "800", marginTop: 10 } }, draft.name || "Badge-Name"),
                h(View, { style: { flexDirection: "row", alignItems: "center", marginTop: 14, backgroundColor: C.card2, borderRadius: 12, padding: 10, alignSelf: "stretch" } },
                    h(Avatar, { id: "me", size: 36 }),
                    h(View, { style: { marginLeft: 10, flex: 1 } },
                        h(Text, { style: { color: C.text, fontWeight: "700" } }, userName(myId() || "me")),
                        h(View, { style: { marginTop: 5 } },
                            h(BadgeStrip, { badges: draft.image ? [preview] : [], empty: "Noch kein Bild ausgewählt", size: 20 }))))),

            h(SectionTitle, null, "Name"),
            h(Card, null,
                h(Input, { value: draft.name, placeholder: "z. B. GhostLabs Owner", maxLength: MAX_NAME, onChangeText: function (t) { update({ name: t }); } }),
                h(View, { style: { flexDirection: "row", justifyContent: "space-between", marginTop: 6 } },
                    h(Text, { style: { color: C.faint, fontSize: 11 } }, "Wird angezeigt, wenn man auf das Badge tippt"),
                    h(Text, { style: { color: C.faint, fontSize: 11 } }, (draft.name || "").length + "/" + MAX_NAME))),

            h(SectionTitle, null, "Bild"),
            h(Card, null,
                h(View, { style: { flexDirection: "row", gap: 8 } },
                    h(Button, { kind: "primary", grow: true, icon: "ImageIcon", label: busy ? "Lädt …" : "Galerie", disabled: busy, onPress: function () { pick(pickFromGallery); } }),
                    h(Button, { kind: "secondary", grow: true, icon: "AttachmentIcon", label: "Datei", disabled: busy, onPress: function () { pick(pickFromFiles); } })),
                h(Text, { style: { color: C.muted, fontSize: 12, marginTop: 12, marginBottom: 6 } }, "Oder Bild-Link (https):"),
                h(View, { style: { flexDirection: "row", gap: 8, alignItems: "center" } },
                    h(Input, { style: { flex: 1 }, value: urlText, placeholder: "https://example.com/badge.png", autoCapitalize: "none", keyboardType: "url", onChangeText: setUrlText, onSubmitEditing: applyUrl }),
                    h(Button, { kind: "secondary", small: true, icon: "LinkIcon", label: "Übernehmen", onPress: applyUrl })),
                draft.image ? h(Button, {
                    kind: "ghost", small: true, icon: "TrashIcon", label: "Bild entfernen", style: { marginTop: 8, alignSelf: "flex-start" },
                    onPress: function () { update({ image: "" }); setUrlText(""); },
                }) : null,
                h(Text, { style: { color: C.faint, fontSize: 11, marginTop: 10, lineHeight: 16 } },
                    "Quadratische PNG-Dateien mit transparentem Hintergrund sehen am besten aus. Galerie-Bilder werden auf 160 px verkleinert, „Datei“ übernimmt das Original bis 1 MB. Animierte GIFs werden als Beta unterstützt.")),

            h(SectionTitle, null, "Nutzer (" + draft.users.length + ")"),
            h(Card, null,
                h(View, { style: { flexDirection: "row", flexWrap: "wrap", gap: 8 } },
                    draft.users.length ? draft.users.map(function (u) {
                        return h(View, {
                            key: u,
                            style: { flexDirection: "row", alignItems: "center", backgroundColor: C.bg, borderRadius: 20, padding: 4 },
                        },
                            h(Avatar, { id: u, size: 24 }),
                            h(Pressable, { onPress: function () { copy(u === "me" ? myId() : u, "User-ID kopiert"); } },
                                h(Text, { style: { color: C.text, marginHorizontal: 8, fontWeight: "600" } }, userName(u))),
                            h(Pressable, {
                                accessibilityLabel: "Entfernen",
                                onPress: function () { update({ users: draft.users.filter(function (x) { return x !== u; }) }); },
                                style: { width: 22, height: 22, borderRadius: 11, backgroundColor: C.neutral, alignItems: "center", justifyContent: "center" },
                            }, h(Text, { style: { color: "#ffffff", fontWeight: "900", fontSize: 13, marginTop: -1 } }, "\u00D7")));
                    }) : h(Text, { style: { color: C.faint } }, "Noch keine Nutzer eingetragen.")),
                h(View, { style: { flexDirection: "row", gap: 8, marginTop: 12, alignItems: "center" } },
                    h(Input, { style: { flex: 1 }, value: userText, placeholder: "User-ID oder <@ID>", autoCapitalize: "none", onChangeText: setUserText, onSubmitEditing: function () { addUser(userText); } }),
                    h(Button, { kind: "primary", small: true, icon: "PlusSmallIcon", iconFallback: "+", label: "Hinzufügen", onPress: function () { addUser(userText); } })),
                hasMe ? null : h(Button, {
                    kind: "ghost", small: true, icon: "PlusSmallIcon", iconFallback: "+", label: "Mich selbst hinzufügen", style: { marginTop: 8, alignSelf: "flex-start" },
                    onPress: function () { update({ users: draft.users.concat(["me"]) }); },
                }),
                h(Text, { style: { color: C.faint, fontSize: 11, marginTop: 10, lineHeight: 16 } },
                    "Im Chat geht es schneller: Reagiere mit der Medaille auf eine Nachricht oder nutze /badges.")),

            h(Card, null,
                h(SwitchRow, { first: true, label: "Badge aktiv", sub: "Deaktivierte Badges bleiben gespeichert, werden aber nicht angezeigt.", value: draft.enabled, onChange: function (v) { update({ enabled: v }); } })),

            h(View, { style: { flexDirection: "row", gap: 8, marginTop: 4 } },
                h(Button, { kind: "success", grow: true, icon: "CheckmarkLargeIcon", label: isNew ? "Badge erstellen" : "Speichern", onPress: submit }),
                h(Button, { kind: "secondary", label: "Abbrechen", onPress: props.onClose })),
            isNew ? null : h(Button, { kind: "danger", icon: "TrashIcon", label: "Badge löschen", style: { marginTop: 8 }, onPress: remove }),
            h(View, { style: { height: 30 } }));
    }

    // ================================================================
    // Vorlagen-Ansicht
    // ================================================================

    function TemplatePage(props) {
        return h(View, null,
            h(PageHeader, { title: "Vorlagen", onBack: props.onBack }),
            h(Text, { style: { color: C.muted, fontSize: 13, marginBottom: 12, marginLeft: 4, lineHeight: 18 } },
                "Wähle eine Vorlage aus. Name, Bild und Nutzer kannst du anschließend anpassen."),
            h(View, { style: { flexDirection: "row", flexWrap: "wrap", justifyContent: "space-between" } },
                TEMPLATES.map(function (t) {
                    return h(Pressable, {
                        key: t.name,
                        onPress: function () { props.onPick(t); },
                        style: function (state) {
                            return {
                                width: "31.5%", backgroundColor: state.pressed ? C.card2 : C.card, borderRadius: 14,
                                paddingVertical: 14, paddingHorizontal: 6, marginBottom: 10, alignItems: "center", borderWidth: 1, borderColor: C.line,
                            };
                        },
                    },
                        h(BadgeImage, { uri: t.icon, size: 34 }),
                        h(Text, { numberOfLines: 2, style: { color: C.text, fontSize: 12, fontWeight: "600", marginTop: 8, textAlign: "center" } }, t.name));
                })));
    }

    // ================================================================
    // Startseite der Einstellungen
    // ================================================================

    function BadgeCard(props) {
        var b = props.badge;
        var others = b.users.filter(function (u) { return u !== "me"; }).length;
        var parts = [];
        if (b.users.indexOf("me") !== -1) parts.push("Ich");
        if (others) parts.push(plural(others, "weiterer Nutzer", "weitere Nutzer"));
        var who = parts.length ? parts.join(" + ") : "Keine Nutzer";

        return h(Card, { style: { opacity: b.enabled ? 1 : 0.6 } },
            h(View, { style: { flexDirection: "row", alignItems: "center" } },
                h(Pressable, {
                    onPress: props.onEdit,
                    style: { width: 52, height: 52, borderRadius: 14, backgroundColor: C.bg, alignItems: "center", justifyContent: "center" },
                }, h(BadgeImage, { uri: b.image, size: 34 })),
                h(Pressable, { onPress: props.onEdit, style: { flex: 1, marginLeft: 12 } },
                    h(Text, { numberOfLines: 1, style: { color: C.text, fontSize: 16, fontWeight: "800" } }, b.name),
                    h(Text, { numberOfLines: 1, style: { color: C.muted, fontSize: 12, marginTop: 2 } }, who + (b.enabled ? "" : " · Deaktiviert"))),
                h(Switch, {
                    value: b.enabled,
                    onValueChange: function (v) { b.enabled = v; save(); },
                    trackColor: { false: C.neutral, true: C.brand }, thumbColor: "#ffffff",
                })),
            h(View, { style: { flexDirection: "row", gap: 6, marginTop: 12 } },
                h(Button, { small: true, icon: "ArrowSmallUpIcon", iconFallback: "\u2191", a11y: "Nach oben", disabled: props.first, onPress: function () { props.onMove(-1); } }),
                h(Button, { small: true, icon: "ArrowSmallDownIcon", iconFallback: "\u2193", a11y: "Nach unten", disabled: props.last, onPress: function () { props.onMove(1); } }),
                h(Button, { small: true, kind: "primary", grow: true, icon: "PencilIcon", label: "Bearbeiten", onPress: props.onEdit })),
            h(View, { style: { flexDirection: "row", gap: 6, marginTop: 6 } },
                h(Button, { small: true, grow: true, icon: "CopyIcon", label: "Duplizieren", onPress: props.onDuplicate }),
                h(Button, { small: true, grow: true, icon: "LinkIcon", label: "Code", onPress: props.onShare }),
                h(Button, { small: true, kind: "danger", icon: "TrashIcon", a11y: "Löschen", iconFallback: "X", onPress: props.onDelete })));
    }

    function HomePage(props) {
        var importState = React.useState("");
        var importText = importState[0], setImportText = importState[1];
        var me = myId();
        var ownBadges = me ? extendProfile(me, []).map(function (pb) {
            var badge = BADGES.filter(function (b) { return ID_PREFIX + b.id === pb.id; })[0];
            return badge || null;
        }).filter(Boolean) : [];

        var people = {};
        BADGES.forEach(function (b) {
            b.users.forEach(function (u) { people[u === "me" ? me || "me" : u] = true; });
        });

        function setOption(key, value) {
            OPTS[key] = value;
            save();
        }

        function move(index, direction) {
            var target = index + direction;
            if (target < 0 || target >= BADGES.length) return;
            var tmp = BADGES[index];
            BADGES[index] = BADGES[target];
            BADGES[target] = tmp;
            // Manuelle Sortierung hat Vorrang vor der Panel-Reihenfolge der Custom Badges
            var l = layout();
            if (l.order && l.order.length) l.order = l.order.filter(function (id) { return !isOurTypeId(id); });
            save();
        }

        function runImport(text) {
            try {
                var count = importJson(text);
                setImportText("");
                toast(plural(count, "Badge", "Badges") + " importiert");
            } catch (e) {
                toast(errText(e));
            }
        }

        var stats = [
            ["Badges", BADGES.length],
            ["Aktiv", BADGES.filter(function (b) { return b.enabled; }).length],
            ["Nutzer", Object.keys(people).length],
        ];

        var medal = assetId("MedalIcon");

        return h(View, null,
            h(Card, { style: { padding: 18, borderColor: C.brand } },
                h(View, { style: { flexDirection: "row", alignItems: "center" } },
                    h(View, { style: { width: 48, height: 48, borderRadius: 14, backgroundColor: C.brand, alignItems: "center", justifyContent: "center" } },
                        medal != null
                            ? h(Image, { source: medal, style: { width: 26, height: 26, tintColor: "#ffffff" } })
                            : h(Text, { style: { color: "#ffffff", fontSize: 18, fontWeight: "900" } }, "CB")),
                    h(View, { style: { marginLeft: 12, flex: 1 } },
                        h(View, { style: { flexDirection: "row", alignItems: "center" } },
                            h(Text, { style: { color: C.text, fontSize: 20, fontWeight: "900" } }, "Custom Badges"),
                            h(Tag, null, "BETA")),
                        h(Text, { style: { color: C.muted, fontSize: 12, marginTop: 2 } }, "Made by S1paQ · Version " + VERSION))),
                h(View, { style: { flexDirection: "row", gap: 8, marginTop: 14 } },
                    stats.map(function (s) {
                        return h(View, { key: s[0], style: { flex: 1, backgroundColor: C.bg, borderRadius: 12, paddingVertical: 10, alignItems: "center" } },
                            h(Text, { style: { color: C.text, fontSize: 20, fontWeight: "900" } }, String(s[1])),
                            h(Text, { style: { color: C.faint, fontSize: 11, fontWeight: "700" } }, s[0]));
                    })),
                h(Text, { style: { color: C.muted, fontSize: 12, marginTop: 14, marginBottom: 6 } }, "Vorschau deines Profils"),
                h(BadgeStrip, {
                    badges: ownBadges,
                    empty: OPTS.enabled ? "Du hast dir noch kein Badge zugewiesen." : "Custom Badges sind ausgeschaltet.",
                })),

            h(View, { style: { flexDirection: "row", gap: 8, marginBottom: 12 } },
                h(Button, {
                    kind: "primary", grow: true, icon: "PlusSmallIcon", iconFallback: "+", label: "Neues Badge",
                    onPress: function () { props.onEdit({ id: newId(), name: "", image: "", enabled: true, users: ["me"], created: Date.now() }); },
                }),
                h(Button, { kind: "secondary", grow: true, icon: "StarIcon", label: "Vorlagen", onPress: props.onTemplates })),

            h(SectionTitle, null, "Deine Badges (" + BADGES.length + ")"),
            BADGES.length ? BADGES.map(function (b, i) {
                return h(BadgeCard, {
                    key: b.id,
                    badge: b,
                    first: i === 0,
                    last: i === BADGES.length - 1,
                    onEdit: function () { props.onEdit(b); },
                    onMove: function (dir) { move(i, dir); },
                    onDuplicate: function () {
                        var copyOf = normalizeBadge(Object.assign({}, b, { id: newId(), name: (b.name + " (Kopie)").slice(0, MAX_NAME), created: Date.now() }));
                        BADGES.splice(i + 1, 0, copyOf);
                        save();
                        toast("Badge dupliziert");
                    },
                    onShare: function () {
                        copy(exportJson([{ name: b.name, image: b.image, enabled: true, users: [] }]), "Badge-Code kopiert");
                    },
                    onDelete: function () {
                        confirmDanger("Badge löschen", "„" + b.name + "“ wird bei allen Nutzern entfernt.", "Löschen", function () {
                            BADGES = BADGES.filter(function (x) { return x.id !== b.id; });
                            save();
                            toast("Badge gelöscht");
                        });
                    },
                });
            }) : h(Card, { style: { alignItems: "center", paddingVertical: 26 } },
                medal != null ? h(Image, { source: medal, style: { width: 40, height: 40, tintColor: C.faint } }) : null,
                h(Text, { style: { color: C.text, fontWeight: "800", fontSize: 16, marginTop: 10 } }, "Noch keine Badges"),
                h(Text, { style: { color: C.muted, fontSize: 13, marginTop: 4, textAlign: "center", lineHeight: 18 } },
                    "Tippe auf „Neues Badge“, wähle ein Bild und vergib einen Namen.")),

            h(SectionTitle, null, "Einstellungen"),
            h(Card, null,
                h(SwitchRow, { first: true, label: "Custom Badges anzeigen", sub: "Hauptschalter für alle Badges dieses Plugins.", value: OPTS.enabled, onChange: function (v) { setOption("enabled", v); } }),
                h(SwitchRow, { label: "In „Deine Abzeichen“ anzeigen", sub: "Zeigt deine Custom Badges im Discord-Panel, wo du sie auch ausblenden und sortieren kannst.", value: OPTS.panel, onChange: function (v) { setOption("panel", v); } }),
                h(SwitchRow, { label: "Schnellmenü per Medaillen-Reaktion", sub: "Eine Medaillen-Reaktion wird nicht gesetzt, stattdessen öffnet sich das Badge-Menü für den Verfasser.", value: OPTS.reaction, onChange: function (v) { setOption("reaction", v); } }),
                h(SwitchRow, { label: "Nur Custom Badges zeigen", sub: "Blendet Discords eigene Badges bei Nutzern mit Custom Badges aus.", value: OPTS.hideReal, onChange: function (v) { setOption("hideReal", v); } }),
                h(View, { style: { borderTopWidth: 1, borderTopColor: C.line, paddingTop: 10 } },
                    h(Text, { style: { color: C.text, fontSize: 15, fontWeight: "600" } }, "Position"),
                    h(Segmented, {
                        value: OPTS.position,
                        onChange: function (v) { setOption("position", v); },
                        options: [{ label: "Vor Discord-Badges", value: "start" }, { label: "Nach Discord-Badges", value: "end" }],
                    }))),

            h(SectionTitle, null, "Backup und Teilen"),
            h(Card, null,
                h(View, { style: { flexDirection: "row", gap: 8 } },
                    h(Button, {
                        grow: true, icon: "ShareIcon", label: "Exportieren", disabled: !BADGES.length,
                        onPress: function () { shareText("Custom Badges Backup", exportJson()).catch(function () { copy(exportJson(), "Backup kopiert"); }); },
                    }),
                    h(Button, { grow: true, icon: "CopyIcon", label: "Kopieren", disabled: !BADGES.length, onPress: function () { copy(exportJson(), "Backup kopiert"); } })),
                h(Text, { style: { color: C.muted, fontSize: 12, marginTop: 12, marginBottom: 6 } }, "Badge-Code oder Backup einfügen"),
                h(Input, {
                    value: importText, multiline: true, autoCapitalize: "none", placeholder: "{\"format\":\"" + EXPORT_FORMAT + "\", …}",
                    style: { minHeight: 70, textAlignVertical: "top" }, onChangeText: setImportText,
                }),
                h(View, { style: { flexDirection: "row", gap: 8, marginTop: 8 } },
                    h(Button, { kind: "primary", grow: true, icon: "DownloadIcon", label: "Importieren", disabled: !importText.trim(), onPress: function () { runImport(importText); } }),
                    h(Button, { grow: true, icon: "PaperIcon", label: "Aus Zwischenablage", onPress: function () { readClipboard().then(runImport, function (e) { toast(errText(e)); }); } })),
                h(Text, { style: { color: C.faint, fontSize: 11, marginTop: 8 } }, "Importierte Badges werden hinzugefügt. Vorhandene Badges bleiben erhalten.")),

            BADGES.length ? h(Button, {
                kind: "danger", icon: "TrashIcon", label: "Alle Badges löschen", style: { marginTop: 4 },
                onPress: function () {
                    confirmDanger("Alle Badges löschen", "Alle " + BADGES.length + " Badges werden entfernt. Erstelle vorher ein Backup, wenn du sie behalten möchtest.", "Alle löschen", function () {
                        BADGES = [];
                        LAYOUTS = {};
                        save();
                        toast("Alle Badges gelöscht");
                    });
                },
            }) : null,

            h(Text, { style: { color: C.faint, fontSize: 11, textAlign: "center", marginTop: 18, marginBottom: 30, lineHeight: 16 } },
                "Custom Badges (Beta) · Made by S1paQ\nCustom Badges sind nur in deinem Endcord sichtbar."));
    }

    function SettingsPage() {
        useUpdates();
        var viewState = React.useState({ name: "home" });
        var view = viewState[0], setView = viewState[1];
        var goHome = function () { setView({ name: "home" }); };

        var body;
        if (view.name === "edit") {
            body = h(Editor, { key: view.draft.id, draft: view.draft, onClose: goHome });
        } else if (view.name === "templates") {
            body = h(TemplatePage, {
                onBack: goHome,
                onPick: function (t) {
                    setView({ name: "edit", draft: { id: newId(), name: t.name, image: t.icon, enabled: true, users: ["me"], created: Date.now() } });
                },
            });
        } else {
            body = h(HomePage, {
                onEdit: function (b) { setView({ name: "edit", draft: b }); },
                onTemplates: function () { setView({ name: "templates" }); },
            });
        }

        return h(ScrollView, {
            style: { flex: 1, backgroundColor: C.bg },
            contentContainerStyle: { padding: 14 },
            keyboardShouldPersistTaps: "handled",
        }, body);
    }

    // ================================================================
    // Plugin-Lebenszyklus
    // ================================================================

    function safely(label, fn) {
        try {
            fn();
        } catch (e) {
            log.error("Custom Badges: " + label + " fehlgeschlagen", e);
            return e;
        }
        return null;
    }

    return {
        onLoad: function () {
            load();
            registerBadgeTypes();
            var profileError = safely("Profil-Patch", patchProfile);
            safely("Panel-Patch", patchPanel);
            safely("Reaktions-Patch", patchReaction);
            registerCommand();
            redraw();
            if (profileError) toast("Custom Badges: " + errText(profileError));
        },
        onUnload: function () {
            unpatches.forEach(function (unpatch) { try { unpatch(); } catch (e) { } });
            unpatches = [];
            sources = {};
            profileCache = {};
            catalogCache = {};
            redraw();
        },
        settings: SettingsPage,
    };
})()
