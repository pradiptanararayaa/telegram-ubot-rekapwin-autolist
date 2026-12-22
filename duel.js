module.exports = function registerDuel({ bot, db, OWNERS, onTextMode, botOnMode, safeSendMessage, getFee, hitungSaldo, escapeMarkdownUnderscore, getM1Only, setM1Only, isUserAdmin }) {

// M1 ONLY: tampilkan pemenang saja, tanpa skor 2-0/2-1.
function fmtWin(game, chatId) {
    return getM1Only(chatId) ? game.winner : `${game.winner} ${game.score}`;
}

const rekapSessions = new Map();

// ===== AUTOLIST =====
// Pemain terdaftar (per grup) mengirim "K 20" / "B 20"; selama timer aktif taruhan terakhir menggantikan yang lama.
const autoListSessions = new Map();
const AUTOLIST_DEFAULT_MS = 60 * 1000;

function parseAutoListDuration(raw) {
    const m = String(raw || '').trim().match(/^(\d+)\s*([sm]?)$/i);
    if (!m) return null;
    const n = parseInt(m[1], 10);
    if (!n) return null;
    return n * ((m[2] || 's').toLowerCase() === 'm' ? 60 * 1000 : 1000);
}

function autoListUserKey(raw) {
    const v = String(raw || '').trim();
    if (/^\d+$/.test(v)) return `id:${v}`;
    return `u:${v.replace(/^@/, '').toLowerCase()}`;
}

async function getAutoListNickname(chatId, from) {
    const keys = [`id:${from.id}`];
    if (from.username) keys.unshift(`u:${from.username.toLowerCase()}`);
    for (const key of keys) {
        const [rows] = await db.query(
            "SELECT nickname FROM autolist_members WHERE chat_id = ? AND user_key = ?",
            [chatId, key]
        );
        if (rows.length) return rows[0].nickname;
    }
    return null;
}

async function finishAutoList(chatId, session, reason = 'waktu habis') {
    if (autoListSessions.get(chatId) !== session) return;
    autoListSessions.delete(chatId);
    clearTimeout(session.timer);

    const entries = [...session.entries.values()];
    const formatTeam = (team) => {
        const list = entries.filter(e => e.team === team);
        return list.length ? list.map(e => `${e.nickname} ${e.amount}`).join('\n') : '(kosong)';
    };

    await safeSendMessage(
        chatId,
        `⏰ AUTOLIST SELESAI (${reason})\n\nK:\n${formatTeam('K')}\n\nB:\n${formatTeam('B')}`
    );
}

async function calculateResetLWProfit(admin, gameData, chatId) {
    try {
        const arrayBL = gameData.map(game => game.balance || 0).filter(bal => bal > 0);
        const totalBL = arrayBL.reduce((sum, bal) => sum + bal, 0);
        const totalGame = arrayBL.length;
        const lastBL = arrayBL.length > 0 ? arrayBL[arrayBL.length - 1] : 0;
        const totalKeuntungan = arrayBL.reduce((sum, bal) => sum + getFee(bal), 0);
        const { saldo } = await getPreviousData(admin);
        const totalSaldo = Object.values(saldo).reduce((sum, v) => sum + (v > 0 ? v : 0), 0);
        const allBL = arrayBL.map(bl => `[[${bl}]]`).join(' | ');
        const gameDataFormatted = gameData.map(game => 
            `GAME ${game.number} : ${fmtWin(game, chatId)}`
        ).join('\n');
        const escapedAdmin = escapeMarkdownUnderscore(admin);
        const result = `
--------------------------------------------------------------------
-> Fee Diperoleh : ${totalKeuntungan}
-> Total BL : ${totalBL}
-> Last BL : ${lastBL}
-> All BL : ${allBL}
--------------------------------------------------------------------
-> Game Data : (${totalGame})
${gameDataFormatted}
--------------------------------------------------------------------
-> Total Saldo : ${totalSaldo}
--------------------------------------------------------------------
        `;
        return result;
    } catch (error) {
        console.error("❌ ERROR in calculateResetLWProfit:", error);
        return "⚠️ Terjadi kesalahan saat menghitung keuntungan!";
    }
}
async function duelIsGroupWhitelisted(chatId) {
    const [rows] = await db.query("SELECT 1 FROM whitelist WHERE group_id = ?", [chatId]);
    return rows.length > 0;
}
onTextMode('duel', /\/whitelist/, async (msg) => {
    const chatId = msg.chat.id;
    const userId = msg.from.id;

    if (!OWNERS.includes(userId)) {
        return safeSendMessage(chatId, "❌ Hanya pemilik bot yang dapat menambahkan grup ke whitelist.");
    }

    try {
        await db.query("INSERT INTO whitelist (group_id) VALUES (?) ON CONFLICT(group_id) DO UPDATE SET group_id = excluded.group_id", [chatId]);
        safeSendMessage(chatId, "✅ Grup ini telah ditambahkan ke whitelist!");
    } catch (error) {
        console.error("❌ ERROR:", error);
        safeSendMessage(chatId, "⚠️ Terjadi kesalahan dalam menambahkan grup ke whitelist!");
    }
});
async function getPreviousData(admin) {
    const [rows] = await db.query("SELECT hasil FROM rekap_duel WHERE LOWER(admin) = LOWER(?) ORDER BY created_at DESC, id DESC LIMIT 1", [admin]);

    let saldo = {}, hutang = {}, gameHistory = [], gameNumber = 1;

    if (rows.length > 0) {
        const previousResult = rows[0].hasil;

        const gameMatches = previousResult.match(/Game \d+ : [KB] \d+-\d+/g);
        if (gameMatches) {
            gameHistory = gameMatches;
            gameNumber = gameMatches.length + 1;
        }

        const saldoMatches = previousResult.match(/- (.+?): (-?\d+)/g);
        saldoMatches?.forEach(match => {
            let parts = match.split(": ");
            let nama = parts[0].replace("- ", "").trim();
            let jumlah = parseInt(parts[1]) || 0;
            if (jumlah < 0) {
                hutang[nama] = jumlah;
            } else {
                saldo[nama] = jumlah;
            }
        });
    }
    return { saldo, hutang, gameHistory, gameNumber };
}

function parsePlayer(player) {
    const parts = player.trim().split(/\s+/);
    let namaParts = [];
    let jumlah = 0;
    let lf = false;
    let p = false;
    let sudahAdaAngka = false;   // P hanya dianggap flag jika muncul SETELAH angka

    for (let part of parts) {
        let matchGabung = part.match(/^(\d+)(lf|p|lfp|plf)?$/i);
        if (matchGabung) {
            jumlah = parseInt(matchGabung[1]);
            sudahAdaAngka = true;
            if (matchGabung[2]) {
                const tag = matchGabung[2].toLowerCase();
                lf = tag.includes("lf");
                p = tag.includes("p");
            }
        } else if (/^\d+$/.test(part)) {
            jumlah = parseInt(part);
            sudahAdaAngka = true;
        } else if (part.toLowerCase() === "lf") {
            lf = true;
        } else if (part.toLowerCase() === "p") {
            if (sudahAdaAngka) p = true;     // "1000 P"  -> flag p
            else namaParts.push(part);       // "P dodi"  -> bagian dari nama
        } else {
            namaParts.push(part);
        }
    }

    const nama = namaParts.join(" ");
    return [nama.trim(), jumlah, lf, p];
}
async function rekapWin(chatId, pemenang, skorA, skorB, fee, replyText, admin, callbackQuery) {
    try {
        if (!callbackQuery || !callbackQuery.from || !callbackQuery.from.id || !callbackQuery.message) {
            throw new Error("Objek callbackQuery tidak valid atau tidak memiliki properti from/message!");
        }

        const dataKecil = [];
        const dataBesar = [];
        const { saldo: previousSaldo, hutang: previousHutang, gameHistory } = await getPreviousData(admin);
        const saldo = { ...previousSaldo };
        const hutang = { ...previousHutang };
        const userTags = {};
        const isLF = {};
        const isP = {};
        let gameData = [];
        let roll = null;
        let device = null;
        let mode = null;

        const [rows] = await db.query(
            "SELECT game_data, roll, device FROM rekap_duel WHERE LOWER(admin) = LOWER(?) ORDER BY created_at DESC, id DESC LIMIT 1",
            [admin]
        );
        if (rows.length > 0 && rows[0].game_data) {
            gameData = JSON.parse(rows[0].game_data || "[]");
            roll = rows[0].roll;
            device = rows[0].device;
            gameData.forEach((game) => {
                [...game.kecil, ...game.besar].forEach(({ nama, lf }) => {
                    if (lf) {
                        isLF[nama.toLowerCase()] = true;
                    }
                });
            });
        }

        const gameNumber = gameData.length + 1;
        const existingGame = gameData.find(
            (g) => g.number === gameNumber && g.winner === pemenang && g.score === `${skorA}-${skorB}`
        );
        if (existingGame) {
            throw new Error("Game ini sudah direkap sebelumnya!");
        }

        if (rows.length === 0) {
            const userId = callbackQuery.from.id;
            const requestMessage = await safeSendMessage(chatId, "Apa browser yang anda gunakan?", { 
                reply_to_message_id: callbackQuery.message.message_id 
            });
            roll = await new Promise((resolve) => {
                const timeout = setTimeout(() => {
                    safeSendMessage(chatId, "⚠️ Timeout: Gagal mendapatkan input browser!");
                    resolve(null);
                }, 30000);
                const messageHandler = (response) => {
                    if (response.reply_to_message && response.reply_to_message.message_id === requestMessage.message_id && 
                        response.from && response.from.id === userId && response.chat.id === chatId) {
                        bot.removeListener('message', messageHandler);
                        clearTimeout(timeout);
                        resolve(response.text.trim());
                    }
                };
                bot.on('message', messageHandler);
            });

            if (!roll) {
                throw new Error("Gagal mendapatkan input browser! Jangan jelek, biar ga error tolol..⚠️");
            }

            const deviceMessage = await safeSendMessage(chatId, "Apa device yang anda gunakan?", { 
                reply_to_message_id: callbackQuery.message.message_id 
            });
            device = await new Promise((resolve) => {
                const timeout = setTimeout(() => {
                    safeSendMessage(chatId, "⚠️ Timeout: Gagal mendapatkan input device!");
                    resolve(null);
                }, 30000);
                const messageHandler = (response) => {
                    if (response.reply_to_message && response.reply_to_message.message_id === deviceMessage.message_id && 
                        response.from && response.from.id === userId && response.chat.id === chatId) {
                        bot.removeListener('message', messageHandler);
                        clearTimeout(timeout);
                        resolve(response.text.trim());
                    }
                };
                bot.on('message', messageHandler);
            });

            if (!device) {
                throw new Error("Gagal mendapatkan input device! Jangan jelek, biar ga error tolol..⚠️");
            }
        }

        console.log("Parsing replyText:", replyText);
        const lines = replyText.split("\n").map((l) => l.trim()).filter(Boolean);

        for (const line of lines) {
            if (line.includes(":")) {
                const [keyRaw] = line.split(":").map((part) => part.trim().toLowerCase());
                if (["kecil", "k"].includes(keyRaw)) {
                    mode = "kecil";
                    continue;
                }
                if (["besar", "b"].includes(keyRaw)) {
                    mode = "besar";
                    continue;
                }
            }

            if (mode) {
                const [namaRaw, jumlah, lf, p] = parsePlayer(line);
                const nama = namaRaw.toLowerCase();

                if (!isNaN(jumlah) && jumlah > 0) {
                    userTags[nama] = "";
                    isLF[nama] = lf || isLF[nama] || false;
                    isP[nama] = p;

                    console.log(`Parsed: nama=${nama}, jumlah=${jumlah}, lf=${lf}, p=${p}`);
                    if (p && (saldo[nama] || 0) < jumlah) {
                        throw new Error(`Saldo ${nama} tidak cukup untuk taruhan ${jumlah}!`);
                    }
                    (mode === "kecil" ? dataKecil : dataBesar).push({ nama, jumlah, lf, p });
                }
            }
        }

        if (dataKecil.length === 0 || dataBesar.length === 0) {
            await safeSendMessage(chatId, "Periksa Rekaplist anda, kemungkinan ada kata atau simbol di belakang saldo yang tidak terdeteksi oleh bot, sehingga data 0");
        }

        const totalKecil = dataKecil.reduce((sum, { jumlah }) => sum + jumlah, 0);
        const totalBesar = dataBesar.reduce((sum, { jumlah }) => sum + jumlah, 0);
        if (totalKecil !== totalBesar) {
            throw new Error(`Taruhan tidak balance! Kecil: ${totalKecil}, Besar: ${totalBesar}`);
        }
        const gameBalance = totalKecil;
        console.log(`Game Balance: ${gameBalance}, Kecil: ${totalKecil}, Besar: ${totalBesar}`);

        let totalKalah = 0;
        const pihakMenang = pemenang === "K" ? dataKecil : dataBesar;
        const pihakKalah = pemenang === "K" ? dataBesar : dataKecil;

        pihakKalah.forEach(({ nama, jumlah, lf, p }) => {
            const normalizedNama = nama.toLowerCase();
            totalKalah += jumlah;
            console.log(`Pihak Kalah: ${normalizedNama}, jumlah=${jumlah}, lf=${lf}, p=${p}`);

            if (lf) {
                if (saldo[normalizedNama] !== undefined) {
                    saldo[normalizedNama] -= jumlah;
                    if (saldo[normalizedNama] < 0) {
                        hutang[normalizedNama] = (hutang[normalizedNama] || 0) + saldo[normalizedNama];
                        delete saldo[normalizedNama];
                    } else if (saldo[normalizedNama] === 0) {
                        delete saldo[normalizedNama];
                    }
                } else {
                    hutang[normalizedNama] = (hutang[normalizedNama] || 0) - jumlah;
                }
            } else {
                if (saldo[normalizedNama] !== undefined) {
                    saldo[normalizedNama] -= jumlah;
                    if (saldo[normalizedNama] <= 0) {
                        delete saldo[normalizedNama];
                    }
                }
            }
        });

        const hasLF = pihakMenang.some((p) => p.lf);
        const totalMenang = hitungSaldo(totalKalah, hasLF);
        console.log(
            `Total kalah: ${totalKalah}, Fee: ${getFee(totalKalah)}, Total menang: ${totalMenang}, hasLF: ${hasLF}`
        );

        const pihakMenangLF = pihakMenang.filter((x) => x.lf);
        const pihakMenangBiasa = pihakMenang.filter((x) => !x.lf);

        let totalMenangLF = 0;
        pihakMenangLF.forEach(({ nama, jumlah }) => {
            const normalizedNama = nama.toLowerCase();
            const nilaiMenang = jumlah - getFee(jumlah);
            totalMenangLF += nilaiMenang;
            console.log(`Pemenang LF ${normalizedNama}: jumlah=${jumlah}, nilaiMenang=${nilaiMenang}`);

            if (hutang[normalizedNama] !== undefined) {
                hutang[normalizedNama] += nilaiMenang;
                if (hutang[normalizedNama] >= 0) {
                    saldo[normalizedNama] = hutang[normalizedNama];
                    delete hutang[normalizedNama];
                }
            } else {
                saldo[normalizedNama] = (saldo[normalizedNama] || 0) + nilaiMenang;
            }
        });

        pihakMenangBiasa.forEach(({ nama, jumlah, p }) => {
            const normalizedNama = nama.toLowerCase();
            const nilaiMenang = jumlah * 2 - getFee(jumlah);
            console.log(
                `Pemenang Biasa ${normalizedNama}: jumlah=${jumlah}, nilaiMenang=${nilaiMenang}`
            );

            if (hutang[normalizedNama] !== undefined) {
                hutang[normalizedNama] += nilaiMenang;
                if (hutang[normalizedNama] >= 0) {
                    saldo[normalizedNama] = hutang[normalizedNama];
                    delete hutang[normalizedNama];
                }
            } else {
                saldo[normalizedNama] = (saldo[normalizedNama] || 0) + nilaiMenang;
            }

            if (p) {
                saldo[normalizedNama] -= jumlah;
                console.log(`Pemain P ${normalizedNama}: kurangi taruhan=${jumlah}, saldo=${saldo[normalizedNama]}`);
                if (saldo[normalizedNama] <= 0) {
                    delete saldo[normalizedNama];
                }
            }
        });

        const totalSaldo = Object.values(saldo).reduce((sum, v) => sum + (v > 0 ? v : 0), 0);
        console.log(`Total Saldo: ${totalSaldo}, Saldo:`, saldo, `Hutang:`, hutang);

        gameData.push({
            number: gameNumber,
            winner: pemenang,
            score: `${skorA}-${skorB}`,
            kecil: dataKecil,
            besar: dataBesar,
            fee: 0,
            balance: gameBalance
        });


        const formattedGameHistory = gameData.map(game => 
            `GAME ${game.number} : ${fmtWin(game, chatId)} | [[${game.balance < 10 ? '0' + game.balance : game.balance}]]`
        );

        const escapedAdmin = admin.replace(/_/g, '\\_');
         let result = `\nREKAPWIN  |  @${escapedAdmin}\n\nROLL: ${roll || 'TIDAK DIKETAHUI'}\nDEVICE: ${device || 'TIDAK DIKETAHUI'}\n\n${formattedGameHistory.join("\n")}\n\nSALDO PARA BOS💸:\n`;
          result += `> TOTAL : (${totalSaldo})\n`;
        const saldoEntries = Object.entries(saldo).filter(([_, v]) => v > 0);
        result += saldoEntries.length
            ? saldoEntries
                  .map(([n, v]) => `- ${escapeMarkdownUnderscore(n)}: ${v}`)
                  .join("\n")
            : "Belum ada yang kaya";

        result += "\n\nPENJUDI MAKSA🤣:\n";
        const hutangEntries = Object.entries(hutang).filter(([n, v]) => v < 0);
        result += hutangEntries.length
            ? hutangEntries
                  .map(([n, v]) => `- ${escapeMarkdownUnderscore(n)}: ${v}${isLF[n] ? " " : ""}`)
                  .join("\n")
            : "Belum ada yang miskin.";

        await db.query(
            "INSERT INTO rekap_duel (admin, hasil, game_data, roll, device, created_at) VALUES (?, ?, ?, ?, ?, datetime('now'))",
            [admin, result, JSON.stringify(gameData), roll, device]
        );

        const sent = await safeSendMessage(chatId, result, { parse_mode: "Markdown" });
        await bot.pinChatMessage(chatId, sent.message_id);
    } catch (err) {
        console.error("❌ ERROR:", err);
        await safeSendMessage(chatId, "Jangan jelek, biar ga error tolol..⚠️");
    }
}
onTextMode('duel', /\/rekapwin(?:\s+([\d.]+))?/, async (msg, match) => {
    const chatId = msg.chat.id;
    const userId = msg.from.id;
    
    try {
        const [rows] = await db.query("SELECT group_id FROM whitelist WHERE group_id = ?", [chatId]);
        if (rows.length === 0) {
            return safeSendMessage(chatId, "❌ Grup ini tidak terdaftar di whitelist.");
        }
    } catch (err) {
        console.error(err);
        return safeSendMessage(chatId, "⚠️ Terjadi kesalahan saat memeriksa whitelist.");
    }

    try {
        const member = await bot.getChatMember(chatId, userId);
        if (member.status !== "administrator" && member.status !== "creator") {
            return safeSendMessage(chatId, "❌ Hanya admin grup yang dapat menggunakan perintah ini.");
        }
    } catch (err) {
        console.error(err);
        return safeSendMessage(chatId, "⚠️ Gagal memverifikasi status admin.");
    }

    if (!msg.reply_to_message || !msg.reply_to_message.text) {
        return safeSendMessage(chatId, "⚠️ Mohon reply pesan yang berisi daftar kecil & besar!");
    }

    const replyText = msg.reply_to_message.text;
    const feeInput = match[1] ? parseFloat(match[1]) : null;

    if (feeInput !== null && isNaN(feeInput)) {
        return safeSendMessage(chatId, "⚠️ Format fee tidak valid. Contoh: /lw 5.5");
    }

    rekapSessions.set(userId, { replyText, chatId, overrideFee: feeInput });

    safeSendMessage(chatId, "🏆 Siapa yang menang?", {
        reply_markup: {
            inline_keyboard: [
                [
                    { text: "K", callback_data: `rekapwin_team_K_${userId}` },
                    { text: "B", callback_data: `rekapwin_team_B_${userId}` }
                ]
            ]
        }
    });
});
botOnMode('duel', 'callback_query', async (callbackQuery) => {
    const data = callbackQuery.data;
    const fromId = callbackQuery.from.id;
    const chatId = callbackQuery.message.chat.id;
    const messageId = callbackQuery.message.message_id;
    const admin = callbackQuery.from.username
        ? callbackQuery.from.username.replace(/^@/, '')
        : callbackQuery.from.first_name;

    // ✅ Hindari error timeout
    try {
        await bot.answerCallbackQuery(callbackQuery.id);
    } catch (err) {
        console.warn("⚠️ CallbackQuery timeout:", err.message);
        return;
    }

    // 🔹 Handle tombol pilih pemenang (K / B)
    if (data.startsWith("rekapwin_team_")) {
        const [, , team, userIdFromBtn] = data.split('_');

        if (parseInt(userIdFromBtn) !== fromId) {
            return bot.answerCallbackQuery(callbackQuery.id, {
                text: "Sokap Lu YATIM Mencet-Mencet ❌",
                show_alert: true
            });
        }

        const session = rekapSessions.get(parseInt(userIdFromBtn));
        if (!session || session.chatId !== chatId) {
            return bot.answerCallbackQuery(callbackQuery.id, {
                text: "⚠️ Sesi tidak ditemukan atau bukan untuk grup ini.",
                show_alert: true
            });
        }

        if (getM1Only(chatId)) {
            const { replyText, overrideFee } = session;
            try {
                await rekapWin(chatId, team, 1, 0, overrideFee || 0, replyText, admin, callbackQuery);
                rekapSessions.delete(parseInt(userIdFromBtn));
                return bot.editMessageText(`✅ Rekap *${team}* berhasil! Dilakukan oleh @${admin.replace(/_/g, '\\_')}`, {
                    chat_id: chatId,
                    message_id: messageId,
                    parse_mode: "Markdown"
                });
            } catch (error) {
                console.error("❌ ERROR:", error);
                return bot.editMessageText("⚠️ Terjadi kesalahan saat memproses rekap!", {
                    chat_id: chatId,
                    message_id: messageId
                });
            }
        }

        return bot.editMessageText("📊 Berapa skornya?", {
            chat_id: chatId,
            message_id: messageId,
            reply_markup: {
                inline_keyboard: [
                    [
                        { text: "2-0", callback_data: `rekapwin_score_${team}_2_0_${userIdFromBtn}` },
                        { text: "2-1", callback_data: `rekapwin_score_${team}_2_1_${userIdFromBtn}` }
                    ]
                ]
            }
        });
    }

    // 🔹 Handle tombol pilih skor
    if (data.startsWith("rekapwin_score_")) {
        const [, , team, scoreA, scoreB, userIdFromBtn] = data.split('_');

        if (parseInt(userIdFromBtn) !== fromId) {
            return bot.answerCallbackQuery(callbackQuery.id, {
                text: "Gausah Dipencet YATIM! ❌",
                show_alert: true
            });
        }

        const session = rekapSessions.get(parseInt(userIdFromBtn));
        if (!session || session.chatId !== chatId) {
            return bot.answerCallbackQuery(callbackQuery.id, {
                text: "⚠️ Sesi tidak cocok dengan grup.",
                show_alert: true
            });
        }

        const { replyText, overrideFee } = session;

        try {
            await rekapWin(chatId, team, parseInt(scoreA), parseInt(scoreB), overrideFee || 0, replyText, admin, callbackQuery);
            rekapSessions.delete(parseInt(userIdFromBtn));

            const escapedAdmin = admin.replace(/_/g, '\\_');
            return bot.editMessageText(`✅ Rekap *${team}* dengan skor *${scoreA}-${scoreB}* berhasil! Dilakukan oleh @${escapedAdmin}`, {
                chat_id: chatId,
                message_id: messageId,
                parse_mode: "Markdown"
            });
        } catch (error) {
            console.error("❌ ERROR:", error);
            return bot.editMessageText("⚠️ Terjadi kesalahan saat memproses rekap!", {
                chat_id: chatId,
                message_id: messageId
            });
        }
    }
});
onTextMode('duel', /\/rekap_total/, async (msg) => {
    const chatId = msg.chat.id;
    const userId = msg.from.id;

    if (msg.chat.type !== "supergroup" && msg.chat.type !== "group") {
        return safeSendMessage(chatId, "⚠️ Perintah ini hanya bisa digunakan di dalam grup.");
    }

    try {
        const [rows] = await db.query("SELECT 1 FROM whitelist WHERE group_id = ?", [chatId]);
        if (rows.length === 0) {
            return safeSendMessage(chatId, "⚠️ Grup ini belum di-whitelist! Minta pemilik bot untuk menambahkannya.");
        }
    } catch (error) {
        console.error("❌ ERROR:", error);
        return safeSendMessage(chatId, "⚠️ Terjadi kesalahan saat memeriksa whitelist!");
    }

    try {
        const member = await bot.getChatMember(chatId, userId);
        if (member.status !== "administrator" && member.status !== "creator") {
            return safeSendMessage(chatId, "❌ Hanya admin grup yang dapat menggunakan perintah ini.");
        }
    } catch (err) {
        console.error("❌ ERROR:", err);
        return safeSendMessage(chatId, "⚠️ Gagal memverifikasi status admin.");
    }

    const sourceText = msg.reply_to_message ? msg.reply_to_message.text : msg.text;
    if (!sourceText) {
        return safeSendMessage(chatId, "❌ Tidak ada pesan yang dapat diproses. Silakan reply ke pesan yang valid atau masukkan teks.");
    }

    const isReplyCommand = !!msg.reply_to_message;

    let saldoTotal = 0;
    let results = [];
    let totalList = [];
    const sections = sourceText.split('\n\n');
    let useBlueEmoji = true;

    const convertToNumber = (str) => {
        const cleanedStr = str.toLowerCase().replace(/[.,]/g, '').trim();
        if (!isNaN(cleanedStr)) {
            return parseInt(cleanedStr, 10);
        }
        let multiplier = 1;
        if (cleanedStr.includes('jt')) {
            multiplier = 1000;
        }
        const numStr = cleanedStr.replace(/[^\d]/g, '');
        return parseInt(numStr, 10) * multiplier;
    };

    sections.forEach(section => {
        const lines = section.trim().split('\n');
        const [namaLine, ...angkaLines] = lines;

        if (!namaLine.includes(':')) return;

        const nama = namaLine.split(':')[0].trim();
        const isValidName = /^[\w\s/.:,'-]+$/.test(nama);
        if (!isValidName) return;

        let totalBaris = 0;
        let angkaList = [];

        angkaLines.forEach(line => {
            const angkaInLine = [...line.matchAll(/\b\d+(?:[,.]\d+)*\s*[a-z]*\b/gi)].map(match => {
                let angka = convertToNumber(match[0]);
                if (!/\d+\s*LF/i.test(line)) {
                    saldoTotal += angka;
                }
                return angka;
            });

            angkaList.push(...angkaInLine);
            totalBaris += angkaInLine.reduce((sum, angka) => sum + angka, 0);
        });

        if (totalBaris > 0) {
            totalList.push({ nama, total: totalBaris });
            const emoji = useBlueEmoji ? '🔵' : '🔴';
            results.push(`${emoji} *${nama}*: ${angkaList.join(', ')} = *${totalBaris}*`);
            useBlueEmoji = !useBlueEmoji;
        }
    });

    if (totalList.length > 1) {
        const maxTotal = Math.max(...totalList.map(item => item.total));
        const maxNames = totalList.filter(item => item.total === maxTotal).map(item => item.nama);
        const formattedMaxNames = maxNames.join(' dan ');

        totalList.forEach(item => {
            if (item.total < maxTotal) {
                const kekurangan = maxTotal - item.total;
                const emoji = item.total === 0 ? '🔴' : (results.find(r => r.includes(item.nama)) ? (results.find(r => r.includes(item.nama)).charAt(0)) : '🔴');
                results.push(`\n${emoji} *${item.nama}* masih kekurangan *${kekurangan}* untuk menyamai *${formattedMaxNames}*.`);
            }
        });

        if (totalList.every(item => item.total === maxTotal)) {
            results.push(`\n⚖️ *${formattedMaxNames}* sudah seimbang, selamat! 🎉`);
        }
    }

    results.push(`\n💰 *Saldo Anda seharusnya*: *${saldoTotal} K*`);

    const response = results.join('\n\n');
    if (response.trim() !== '') {
        const sentMsg = await bot.sendMessage(chatId, response, { parse_mode: 'Markdown' });

        const maxTotal = Math.max(...totalList.map(item => item.total));
        const isBalanced = totalList.every(item => item.total === maxTotal);

        if (isBalanced) {
            await bot.sendMessage(
                chatId,
                "CEK LIST MASING' NO DRAMA TW ROLL 👌\nDRAMA PAS ROLL HANGUS ‼️",
                { reply_to_message_id: sentMsg.message_id }
            );
        } else {
            const minusList = totalList
                .filter(item => item.total < maxTotal)
                .map(item => {
                    // ambil huruf pertama nama (B/K)
                    const initial = item.nama.trim().charAt(0).toUpperCase();
                    return `${initial} -${maxTotal - item.total}`;
                });

            const bkText = minusList.join(', ');
            await bot.sendMessage(
                chatId,
                `${bkText} ROLL / ECER 2+\nGAS YU SLOT CUAN`,
                { reply_to_message_id: sentMsg.message_id }
            );
        }
    }
});
onTextMode('duel', /\/ganti/, async (msg) => {
    const chatId = msg.chat.id;
    const userId = msg.from.id;
    const admin = msg.from.username || msg.from.first_name;

    if (msg.chat.type !== "group" && msg.chat.type !== "supergroup") {
        return safeSendMessage(chatId, "❌ Perintah ini hanya dapat digunakan di grup.");
    }

    const isWhitelisted = await duelIsGroupWhitelisted(chatId);
    if (!isWhitelisted) {
        return safeSendMessage(chatId, "🚫 Grup ini belum di-whitelist.");
    }

    try {
        const member = await bot.getChatMember(chatId, userId);
        if (member.status !== "administrator" && member.status !== "creator" && !OWNERS.includes(userId)) {
            return safeSendMessage(chatId, "❌ Hanya admin grup atau pemilik bot yang dapat mengganti roll/device.");
        }
    } catch (error) {
        console.error(`Gagal memeriksa status admin untuk userId ${userId}:`, error);
        return safeSendMessage(chatId, "⚠️ Gagal memeriksa status admin.");
    }

    try {
        const rollMessage = await safeSendMessage(chatId, "Apa browser yang anda gunakan?", {
            reply_to_message_id: msg.message_id
        });
        const newRoll = await new Promise((resolve) => {
            const timeout = setTimeout(() => {
                safeSendMessage(chatId, "⚠️ Timeout: Gagal mendapatkan input browser! Silakan coba lagi.");
                resolve(null);
            }, 30000);
            const messageHandler = (response) => {
                if (
                    response.reply_to_message &&
                    response.reply_to_message.message_id === rollMessage.message_id &&
                    response.from &&
                    response.from.id === userId &&
                    response.chat.id === chatId
                ) {
                    bot.removeListener('message', messageHandler);
                    clearTimeout(timeout);
                    resolve(response.text.trim());
                }
            };
            bot.on('message', messageHandler);
        });

        if (!newRoll) {
            return;
        }

        const deviceMessage = await safeSendMessage(chatId, "Apa device yang anda gunakan?", {
            reply_to_message_id: msg.message_id
        });
        const newDevice = await new Promise((resolve) => {
            const timeout = setTimeout(() => {
                safeSendMessage(chatId, "⚠️ Timeout: Gagal mendapatkan input device! Silakan coba lagi.");
                resolve(null);
            }, 30000);
            const messageHandler = (response) => {
                if (
                    response.reply_to_message &&
                    response.reply_to_message.message_id === deviceMessage.message_id &&
                    response.from &&
                    response.from.id === userId &&
                    response.chat.id === chatId
                ) {
                    bot.removeListener('message', messageHandler);
                    clearTimeout(timeout);
                    resolve(response.text.trim());
                }
            };
            bot.on('message', messageHandler);
        });

        if (!newDevice) {
            return;
        }

        let saldo = {}, hutang = {}, gameData = [];
        let isLF = {}, isP = {}, userTags = {};

        const [rows] = await db.query(
            "SELECT game_data FROM rekap_duel WHERE LOWER(admin) = LOWER(?) ORDER BY created_at DESC, id DESC LIMIT 1",
            [admin]
        );

        if (rows.length > 0) {
            gameData = rows[0].game_data ? JSON.parse(rows[0].game_data) : [];
            if (!Array.isArray(gameData)) {
                console.warn(`game_data tidak valid untuk admin ${admin}:`, rows[0].game_data);
                gameData = [];
            }

            const previousData = await getPreviousData(admin);
            saldo = previousData.saldo || {};
            hutang = previousData.hutang || {};

            gameData.forEach((game) => {
                if (game.kecil && game.besar) {
                    [...game.kecil, ...game.besar].forEach(({ nama, lf }) => {
                       if (lf) isLF[nama.toLowerCase()] = true;
                    });
                }
            });
        }

        const formattedGameHistory = gameData.map(game =>
            `GAME ${game.number} : ${fmtWin(game, chatId)} | [${game.balance || 0}]`
        );

        const totalSaldo = Object.values(saldo).reduce((sum, v) => sum + (v > 0 ? v : 0), 0);

        const escapedAdmin = escapeMarkdownUnderscore(admin);
       let result = `\nREKAPWIN  |  @${escapedAdmin}\n\nROLL: ${newRoll || 'TIDAK DIKETAHUI'}\nDEVICE: ${newDevice || 'TIDAK DIKETAHUI'}\n\n${formattedGameHistory.join("\n") || "BELUM ADA GAME"}\n\nSALDO PARA BOS💸:\n> TOTAL : (${totalSaldo})\n`;
     let saldoEntries = Object.entries(saldo).filter(([_, v]) => v > 0);
        result += saldoEntries.length
            ? saldoEntries.map(([n, v]) => `- ${escapeMarkdownUnderscore(n)}: ${v}${isP[n] ? " " : ""} ${userTags[n] || ""}`).join("\n")
            : "Belum ada yang kaya";

        result += "\n\nPENJUDI MAKSA🤣:\n";
        let hutangEntries = Object.entries(hutang).filter(([_, v]) => v < 0);
        result += hutangEntries.length
            ? hutangEntries.map(([n, v]) => `- ${escapeMarkdownUnderscore(n)}: ${v}${isLF[n] ? " " : ""}${isP[n] ? " " : ""} ${userTags[n] || ""}`).join("\n")
            : "Belum ada yang miskin";

        await db.query(
            rows.length === 0
                ? "INSERT INTO rekap_duel (admin, hasil, game_data, roll, device, created_at) VALUES (?, ?, ?, ?, ?, datetime('now'))"
                : "UPDATE rekap_duel SET hasil = ?, game_data = ?, roll = ?, device = ? WHERE LOWER(admin) = LOWER(?) AND id = (SELECT id FROM rekap_duel WHERE LOWER(admin) = LOWER(?) ORDER BY created_at DESC, id DESC LIMIT 1)",
            rows.length === 0
                ? [admin, result, JSON.stringify(gameData), newRoll, newDevice]
                : [result, JSON.stringify(gameData), newRoll, newDevice, admin, admin]
        );

        const sent = await safeSendMessage(
            chatId,
            `✅ ROLL diubah menjadi *${newRoll}* dan DEVICE diubah menjadi *${newDevice}*!\n\n${result}`,
            { parse_mode: "Markdown" }
        );
        await bot.pinChatMessage(chatId, sent.message_id);
    } catch (error) {
        console.error(`❌ ERROR untuk admin ${admin}:`, error);
        safeSendMessage(chatId, "⚠️ Terjadi kesalahan saat mengganti roll/device! Silakan coba lagi.", { parse_mode: "Markdown" });
    }
});
onTextMode('duel', /\/hapusgame\s+([\d\s]+)/, async (msg, match) => {
    const chatId = msg.chat.id;
    const userId = msg.from.id;
    const admin = msg.from.username || msg.from.first_name;

    // Parse game numbers to delete
    const gameNumbersToDelete = match[1]
        .trim()
        .split(/\s+/)
        .map(num => parseInt(num))
        .filter(num => !isNaN(num));

    // Validate chat type and permissions
    if (msg.chat.type !== "group" && msg.chat.type !== "supergroup") {
        return safeSendMessage(chatId, "❌ Perintah ini hanya dapat digunakan di grup.");
    }

    const isWhitelisted = await duelIsGroupWhitelisted(chatId);
    if (!isWhitelisted) {
        return safeSendMessage(chatId, "🚫 Grup ini belum di-whitelist.");
    }

    try {
        const member = await bot.getChatMember(chatId, userId);
        if (member.status !== "administrator" && member.status !== "creator") {
            return safeSendMessage(chatId, "❌ Hanya admin grup yang dapat menghapus game.");
        }
    } catch (error) {
        console.error("Gagal memeriksa admin:", error);
        return safeSendMessage(chatId, "⚠️ Gagal memeriksa status admin.");
    }

    if (gameNumbersToDelete.length === 0) {
        return safeSendMessage(chatId, "⚠️ Harap masukkan nomor game yang valid! Contoh: /hapusgame 2 3 4");
    }

    try {
        // Get the latest game data
        const [rows] = await db.query(
            "SELECT game_data, roll, device FROM rekap_duel WHERE LOWER(admin) = LOWER(?) ORDER BY created_at DESC, id DESC LIMIT 1",
            [admin]
        );

        if (rows.length === 0 || !rows[0].game_data) {
            return safeSendMessage(chatId, "⚠️ Tidak ada rekap duel ditemukan untuk admin ini.");
        }

        let gameData = JSON.parse(rows[0].game_data || "[]");
        let roll = rows[0].roll;
        let device = rows[0].device;

        // Validate game numbers to delete
        const maxGameNumber = gameData.length;
        const invalidNumbers = gameNumbersToDelete.filter(num => num < 1 || num > maxGameNumber);
        if (invalidNumbers.length > 0) {
            return safeSendMessage(
                chatId,
                `⚠️ Nomor game tidak valid: ${invalidNumbers.join(", ")}! Pilih antara 1 sampai ${maxGameNumber}.`
            );
        }

        // Sort numbers in descending order for safe deletion
        const sortedNumbers = [...new Set(gameNumbersToDelete)].sort((a, b) => b - a);
        
        // Delete games and renumber remaining ones
        for (let num of sortedNumbers) {
            gameData.splice(num - 1, 1);
        }
        
        // Renumber remaining games
        gameData.forEach((game, index) => {
            game.number = index + 1;
        });

        // Optimized recalculation of balances
        const { saldo: previousSaldo, hutang: previousHutang } = await getPreviousData(admin);
        let saldo = {};
        let hutang = {};
        let isLF = {};
        let isP = {};

        // First pass: collect all player tags and LF/P statuses
        gameData.forEach((game) => {
            if (game.kecil && game.besar) {
                [...game.kecil, ...game.besar].forEach(({ nama, lf, p }) => {
                    const normalizedNama = nama.toLowerCase();
                    if (lf) isLF[normalizedNama] = true;
                    if (p) isP[normalizedNama] = true;
                });
            }
        });

        // Second pass: process games in batches if needed
        const batchSize = 10; // Process 10 games at a time to prevent memory issues
        for (let i = 0; i < gameData.length; i += batchSize) {
            const batch = gameData.slice(i, i + batchSize);
            
            for (let game of batch) {
                if (!game.kecil || !game.besar || !game.winner) {
                    console.warn(`Game ${game.number} memiliki data tidak valid:`, game);
                    continue;
                }

                const { winner, kecil: dataKecil, besar: dataBesar } = game;

                // Process game results
                const totalKecil = dataKecil.reduce((sum, { jumlah }) => sum + jumlah, 0);
                const totalBesar = dataBesar.reduce((sum, { jumlah }) => sum + jumlah, 0);
                game.balance = totalKecil;

                const pihakKalah = winner === "K" ? dataBesar : dataKecil;
                const pihakMenang = winner === "K" ? dataKecil : dataBesar;

                // Process losing players
                pihakKalah.forEach(({ nama, jumlah, lf }) => {
                    const normalizedNama = nama.toLowerCase();
                    if (lf) {
                        if (saldo[normalizedNama] !== undefined) {
                            saldo[normalizedNama] -= jumlah;
                            if (saldo[normalizedNama] < 0) {
                                hutang[normalizedNama] = (hutang[normalizedNama] || 0) + saldo[normalizedNama];
                                delete saldo[normalizedNama];
                            } else if (saldo[normalizedNama] === 0) {
                                delete saldo[normalizedNama];
                            }
                        } else {
                            hutang[normalizedNama] = (hutang[normalizedNama] || 0) - jumlah;
                        }
                    } else {
                        if (saldo[normalizedNama] !== undefined) {
                            saldo[normalizedNama] -= jumlah;
                            if (saldo[normalizedNama] <= 0) {
                                delete saldo[normalizedNama];
                            }
                        }
                    }
                });

                // Process winning players
                const hasLF = pihakMenang.some(p => p.lf);
                pihakMenang.forEach(({ nama, jumlah, lf, p }) => {
                    const normalizedNama = nama.toLowerCase();
                    const nilaiMenang = lf ? 
                        jumlah - getFee(jumlah) : 
                        jumlah * 2 - getFee(jumlah);

                    if (hutang[normalizedNama] !== undefined) {
                        hutang[normalizedNama] += nilaiMenang;
                        if (hutang[normalizedNama] >= 0) {
                            saldo[normalizedNama] = hutang[normalizedNama];
                            delete hutang[normalizedNama];
                        }
                    } else {
                        saldo[normalizedNama] = (saldo[normalizedNama] || 0) + nilaiMenang;
                    }

                    if (p) {
                        saldo[normalizedNama] -= jumlah;
                        if (saldo[normalizedNama] <= 0) {
                            delete saldo[normalizedNama];
                        }
                    }
                });
            }
        }

        // Format the result message
        const gameHistory = gameData.map(game => 
            `Game ${game.number} : ${fmtWin(game, chatId)} | [[${game.balance || 0}]]`
        );

        const escapedAdmin = escapeMarkdownUnderscore(admin);
        const totalSaldo = Object.values(saldo).reduce((sum, v) => sum + (v > 0 ? v : 0), 0);
        
      let result = `\nREKAPWIN  |  @${escapedAdmin}\n\nROLL: ${roll || 'TIDAK DIKETAHUI'}\nDEVICE: ${device || 'TIDAK DIKETAHUI'}\n\n${gameHistory.join("\n") || "BELUM ADA GAME"}\n\nSALDO PARA BOS💸:\n> TOTAL : (${totalSaldo})\n`;
        
       
        // Add saldo entries
        const saldoEntries = Object.entries(saldo).filter(([_, v]) => v > 0);
        result += saldoEntries.length
            ? saldoEntries.map(([n, v]) => `- ${escapeMarkdownUnderscore(n)}: ${v}${isP[n] ? " " : ""}`).join("\n")
            : "Belum ada yang kaya";

        // Add hutang entries
        result += "\n\nPENJUDI MAKSA🤣:\n";
        const hutangEntries = Object.entries(hutang).filter(([_, v]) => v < 0);
        result += hutangEntries.length
            ? hutangEntries.map(([n, v]) => `- ${escapeMarkdownUnderscore(n)}: ${v}${isLF[n] ? " " : ""}${isP[n] ? " " : ""}`).join("\n")
            : "Belum ada yang miskin";

        // Update database in a transaction
        const conn = await db.getConnection();
        try {
            await conn.beginTransaction();
            
            await conn.query(
                "UPDATE rekap_duel SET hasil = ?, game_data = ? WHERE LOWER(admin) = LOWER(?) AND id = (SELECT id FROM rekap_duel WHERE LOWER(admin) = LOWER(?) ORDER BY created_at DESC, id DESC LIMIT 1)",
                [result, JSON.stringify(gameData), admin, admin]
            );
            
            await conn.commit();
            
            const sent = await safeSendMessage(chatId, result, { parse_mode: "Markdown" });
            await bot.pinChatMessage(chatId, sent.message_id);
        } catch (error) {
            await conn.rollback();
            throw error;
        } finally {
            conn.release();
        }

    } catch (error) {
        console.error("❌ ERROR:", error);
        safeSendMessage(
            chatId, 
            `⚠️ Terjadi kesalahan saat menghapus game! Error: ${error.message}`,
            { parse_mode: "Markdown" }
        );
    }
});
onTextMode('duel', /\/tambah\s+(.+)\s+(\d+)/, async (msg, match) => {
    const chatId = msg.chat.id;
    const userId = msg.from.id;
    const admin = msg.from.username || msg.from.first_name;
    const nama = match[1].trim().toLowerCase();
    const jumlah = parseInt(match[2]);

    if (msg.chat.type !== "group" && msg.chat.type !== "supergroup") {
        return safeSendMessage(chatId, "❌ Perintah ini hanya dapat digunakan di grup.");
    }

    const isWhitelisted = await duelIsGroupWhitelisted(chatId);
    if (!isWhitelisted) {
        return safeSendMessage(chatId, "🚫 Grup ini belum di-whitelist.");
    }

    try {
        const member = await bot.getChatMember(chatId, userId);
        if (member.status !== "administrator" && member.status !== "creator" && !OWNERS.includes(userId)) {
            return safeSendMessage(chatId, "❌ Hanya admin grup atau pemilik bot yang dapat menambahkan saldo.");
        }
    } catch (error) {
        console.error("Gagal memeriksa admin:", error);
        return safeSendMessage(chatId, "⚠️ Gagal memeriksa status admin.");
    }

    if (isNaN(jumlah) || jumlah <= 0) {
        return safeSendMessage(chatId, "⚠️ Jumlah saldo harus angka positif!");
    }

    try {
        const { saldo, hutang, gameHistory } = await getPreviousData(admin);
        let isLF = {};
        let isP = {};
        let userTags = {};

        const [rows] = await db.query(
            "SELECT game_data, roll, device FROM rekap_duel WHERE LOWER(admin) = LOWER(?) ORDER BY created_at DESC, id DESC LIMIT 1",
            [admin]
        );
        let gameData = rows.length > 0 && rows[0].game_data ? JSON.parse(rows[0].game_data) : [];
        let roll = rows[0]?.roll;
        let device = rows[0]?.device;

        if (!roll || !device) {
            console.warn(`ROLL atau DEVICE kosong untuk admin ${admin}: roll=${roll}, device=${device}`);
            const [fallbackRows] = await db.query(
                "SELECT roll, device FROM rekap_duel WHERE LOWER(admin) = LOWER(?) AND roll IS NOT NULL AND device IS NOT NULL ORDER BY created_at DESC, id DESC LIMIT 1",
                [admin]
            );
            if (fallbackRows.length > 0) {
                roll = fallbackRows[0].roll || roll;
                device = fallbackRows[0].device || device;
                console.log(`Menggunakan fallback: roll=${roll}, device=${device}`);
            }
        }

        gameData.forEach((game) => {
            if (game.kecil && game.besar) {
                [...game.kecil, ...game.besar].forEach(({ nama, lf }) => {
                   if (lf) isLF[nama.toLowerCase()] = true;
                });
            }
        });

        saldo[nama] = (saldo[nama] || 0) + jumlah;

        const formattedGameHistory = gameData.map(game => 
            `GAME ${game.number} : ${fmtWin(game, chatId)} | [[${game.balance < 10 ? '0' + game.balance : game.balance}]]`
        );

        const totalSaldo = Object.values(saldo).reduce((sum, v) => sum + (v > 0 ? v : 0), 0);

        const escapedAdmin = escapeMarkdownUnderscore(admin);
       let result = `\nREKAPWIN  |  @${escapedAdmin}\n\nROLL: ${roll || 'TIDAK DIKETAHUI'}\nDEVICE: ${device || 'TIDAK DIKETAHUI'}\n\n${formattedGameHistory.join("\n") || "BELUM ADA GAME"}\n\nSALDO PARA BOS💸:\n> TOTAL : (${totalSaldo})\n`;
        let saldoEntries = Object.entries(saldo).filter(([_, v]) => v > 0);
        result += saldoEntries.length
            ? saldoEntries.map(([n, v]) => `- ${escapeMarkdownUnderscore(n)}: ${v}${isP[n] ? " " : ""} ${userTags[n] || ""}`).join("\n")
       : "Belum ada yang kaya";

        result += "\n\nPENJUDI MAKSA🤣:\n";
        let hutangEntries = Object.entries(hutang).filter(([_, v]) => v < 0);
        result += hutangEntries.length
            ? hutangEntries.map(([n, v]) => `- ${escapeMarkdownUnderscore(n)}: ${v}${isLF[n] ? " " : ""}${isP[n] ? " " : ""} ${userTags[n] || ""}`).join("\n")
              : "Belum ada yang miskin";

        await db.query(
            "INSERT INTO rekap_duel (admin, hasil, game_data, roll, device, created_at) VALUES (?, ?, ?, ?, ?, datetime('now'))",
            [admin, result, JSON.stringify(gameData), roll, device]
        );

        const escapedNama = escapeMarkdownUnderscore(nama);
        const sent = await safeSendMessage(
            chatId,
            `✅ Saldo untuk *${escapedNama}* berhasil ditambahkan sebesar *${jumlah}*!\n\n${result}`,
            { parse_mode: "Markdown" }
        );
        await bot.pinChatMessage(chatId, sent.message_id);
    } catch (error) {
        console.error("❌ ERROR:", error);
        safeSendMessage(chatId, "⚠️ Terjadi kesalahan saat menambahkan saldo!");
    }
});
onTextMode('duel', /\/kurangi(?:\s+.+)+/, async (msg) => {
    const chatId = msg.chat.id;
    const userId = msg.from.id;
    const admin = msg.from.username || msg.from.first_name;

    if (msg.chat.type !== "group" && msg.chat.type !== "supergroup") {
        return safeSendMessage(chatId, "❌ Perintah ini hanya dapat digunakan di grup.");
    }

    const isWhitelisted = await duelIsGroupWhitelisted(chatId);
    if (!isWhitelisted) {
        return safeSendMessage(chatId, "🚫 Grup ini belum di-whitelist.");
    }

    try {
        const member = await bot.getChatMember(chatId, userId);
        if (member.status !== "administrator" && member.status !== "creator" && !OWNERS.includes(userId)) {
            return safeSendMessage(chatId, "❌ Hanya admin grup atau pemilik bot yang dapat mengurangi saldo.");
        }
    } catch (error) {
        console.error("Gagal memeriksa admin:", error);
        return safeSendMessage(chatId, "⚠️ Gagal memeriksa status admin.");
    }

    // Ambil semua pasangan nama jumlah dari teks
    const args = msg.text.split(" ").slice(1);
    if (args.length % 2 !== 0) {
        return safeSendMessage(chatId, "⚠️ Format salah. Contoh: /kurangi asu 2 memek 10");
    }

    const pairs = [];
    for (let i = 0; i < args.length; i += 2) {
        const nama = args[i].toLowerCase();
        const jumlah = parseInt(args[i + 1]);
        if (isNaN(jumlah) || jumlah <= 0) {
            return safeSendMessage(chatId, `⚠️ Jumlah untuk *${nama}* harus angka positif.`, { parse_mode: "Markdown" });
        }
        pairs.push({ nama, jumlah });
    }

    try {
        const { saldo, hutang, gameHistory } = await getPreviousData(admin);
        let isLF = {};
        let isP = {};
        let userTags = {};

        const [rows] = await db.query(
            "SELECT game_data, roll, device FROM rekap_duel WHERE LOWER(admin) = LOWER(?) ORDER BY created_at DESC, id DESC LIMIT 1",
            [admin]
        );
        let gameData = rows.length > 0 && rows[0].game_data ? JSON.parse(rows[0].game_data) : [];
        let roll = rows[0]?.roll;
        let device = rows[0]?.device;

        if (!roll || !device) {
            const [fallbackRows] = await db.query(
                "SELECT roll, device FROM rekap_duel WHERE LOWER(admin) = LOWER(?) AND roll IS NOT NULL AND device IS NOT NULL ORDER BY created_at DESC, id DESC LIMIT 1",
                [admin]
            );
            if (fallbackRows.length > 0) {
                roll = fallbackRows[0].roll || roll;
                device = fallbackRows[0].device || device;
            }
        }

        gameData.forEach((game) => {
            if (game.kecil && game.besar) {
                [...game.kecil, ...game.besar].forEach(({ nama, lf }) => {
                   if (lf) isLF[nama.toLowerCase()] = true;
                });
            }
        });

        // Kurangi saldo atau hutang untuk semua nama
        pairs.forEach(({ nama, jumlah }) => {
            const currentHutang = hutang[nama] || 0;
            if (currentHutang < 0) {
                hutang[nama] = currentHutang + jumlah;
                if (hutang[nama] >= 0) delete hutang[nama];
            } else {
                saldo[nama] = (saldo[nama] || 0) - jumlah;
                if (saldo[nama] <= 0) delete saldo[nama];
            }
        });

        const formattedGameHistory = gameData.map(game => 
            `GAME ${game.number} : ${fmtWin(game, chatId)} | [[${game.balance < 10 ? '0' + game.balance : game.balance}]]`
        );

        const totalSaldo = Object.values(saldo).reduce((sum, v) => sum + (v > 0 ? v : 0), 0);

        const escapedAdmin = escapeMarkdownUnderscore(admin);
         let result = `\nREKAPWIN  |  @${escapedAdmin}\n\nROLL: ${roll || 'TIDAK DIKETAHUI'}\nDEVICE: ${device || 'TIDAK DIKETAHUI'}\n\n${formattedGameHistory.join("\n") || "BELUM ADA GAME"}\n\nSALDO PARA BOS💸:\n> TOTAL : (${totalSaldo})\n`;
        let saldoEntries = Object.entries(saldo).filter(([_, v]) => v > 0);
        result += saldoEntries.length
            ? saldoEntries.map(([n, v]) => `- ${escapeMarkdownUnderscore(n)}: ${v}${isP[n] ? " " : ""} ${userTags[n] || ""}`).join("\n")
            : "Belum ada yang kaya";

        result += "\n\nPENJUDI MAKSA🤣:\n";
        let hutangEntries = Object.entries(hutang).filter(([_, v]) => v < 0);
        result += hutangEntries.length
            ? hutangEntries.map(([n, v]) => `- ${escapeMarkdownUnderscore(n)}: ${v}${isLF[n] ? " " : ""}${isP[n] ? " " : ""} ${userTags[n] || ""}`).join("\n")
            : "Belum ada yang miskin";

        await db.query(
            "INSERT INTO rekap_duel (admin, hasil, game_data, roll, device, created_at) VALUES (?, ?, ?, ?, ?, datetime('now'))",
            [admin, result, JSON.stringify(gameData), roll, device]
        );

        let hasilKurangi = pairs.map(p => `*${escapeMarkdownUnderscore(p.nama)}* -${p.jumlah}`).join("\n");
        const sent = await safeSendMessage(
            chatId,
            `✅ Berhasil mengurangi:\n${hasilKurangi}\n\n${result}`,
            { parse_mode: "Markdown" }
        );
        await bot.pinChatMessage(chatId, sent.message_id);
    } catch (error) {
        console.error("❌ ERROR:", error);
        safeSendMessage(chatId, "⚠️ Terjadi kesalahan saat mengurangi saldo!");
    }
});
onTextMode('duel', /\/prediksi/, async (msg) => {
    const chatId = msg.chat.id;
    const userId = msg.from.id;

    const reply = msg.reply_to_message;
    let admin = msg.from.username || msg.from.first_name;

    // Coba ambil admin dari pesan rekap yang dibalas
    if (reply && reply.text) {
        const match = reply.text.match(/REKAP WIN \(@([^\)]+)\)/);
        if (match) {
            admin = match[1]; // ambil username dari teks
        }
    }

    try {
        const [rows] = await db.query(
            "SELECT game_data FROM rekap_duel WHERE LOWER(admin) = LOWER(?) ORDER BY created_at DESC, id DESC LIMIT 1",
            [admin]
        );

        if (rows.length === 0 || !rows[0].game_data) {
            return safeSendMessage(chatId, `⚠️ Belum ada data game untuk admin *@${admin}*`, { parse_mode: "Markdown" });
        }

        const gameData = JSON.parse(rows[0].game_data || "[]");
        const totalGame = gameData.length;

        if (totalGame < 5) {
            return safeSendMessage(chatId, "⚠️ Minimal 5 game terakhir dibutuhkan untuk prediksi.");
        }

        const last5 = gameData.slice(-5);
        const last10 = gameData.slice(-10);

        let winCount = { K: 0, B: 0 };
        let streakCount = { K: 0, B: 0 };
        let lastWinner = null;
        let streak = 0;

        for (let i = last10.length - 1; i >= 0; i--) {
            const win = last10[i].winner;
            winCount[win]++;
            if (win === lastWinner) {
                streak++;
            } else {
                streak = 1;
                lastWinner = win;
            }
        }
        streakCount[lastWinner] = streak;

        const pola = last5.map(g => g.winner).join("-");

        let prediksi = '';
        let alasan = '';

        if (/^(K-B-K-B-K|B-K-B-K-B)$/.test(pola)) {
            prediksi = last5[4].winner === "K" ? "BESAR" : "KECIL";
            alasan = `📈 Pola bergantian terdeteksi (${pola}) → Prediksi *${prediksi}*`;
        } else if (streakCount.K >= 4) {
            prediksi = "BESAR";
            alasan = `🔥 KECIL menang ${streakCount.K}x berturut-turut → Prediksi *BESAR*`;
        } else if (streakCount.B >= 4) {
            prediksi = "KECIL";
            alasan = `🔥 BESAR menang ${streakCount.B}x berturut-turut → Prediksi *KECIL*`;
        } else if (winCount.K > winCount.B) {
            prediksi = "BESAR";
            alasan = `⚖️ KECIL lebih sering menang (${winCount.K} vs ${winCount.B}) → Prediksi *BESAR*`;
        } else if (winCount.B > winCount.K) {
            prediksi = "KECIL";
            alasan = `⚖️ BESAR lebih sering menang (${winCount.B} vs ${winCount.K}) → Prediksi *KECIL*`;
        } else {
            prediksi = Math.random() < 0.5 ? "KECIL" : "BESAR";
            alasan = `🤖 Data seimbang, memilih acak → *${prediksi}*`;
        }

        const result = `🔮 *Prediksi Rekap @${admin}*\n\n📊 Game terakhir: ${pola}\n🔥 Streak: ${lastWinner} (${streakCount[lastWinner]}x)\n📉 Statistik: K=${winCount.K}, B=${winCount.B}\n\n💡 ${alasan}`;
        await safeSendMessage(chatId, result, { parse_mode: "Markdown" });

    } catch (err) {
        console.error("❌ ERROR:", err);
        await safeSendMessage(chatId, "⚠️ Terjadi kesalahan saat membuat prediksi.");
    }
});
onTextMode('duel', /\/geser\s+(.+)\s+(.+)\s+(\d+)/, async (msg, match) => {
    const chatId = msg.chat.id;
    const userId = msg.from.id;
    const admin = msg.from.username || msg.from.first_name;
    const nick1 = match[1].trim().toLowerCase();
    const nick2 = match[2].trim().toLowerCase();
    const jumlah = parseInt(match[3]);

    if (msg.chat.type !== "group" && msg.chat.type !== "supergroup") {
        return safeSendMessage(chatId, "❌ Perintah ini hanya dapat digunakan di grup.");
    }

    const isWhitelisted = await duelIsGroupWhitelisted(chatId);
    if (!isWhitelisted) {
        return safeSendMessage(chatId, "🚫 Grup ini belum di-whitelist.");
    }

    try {
        const member = await bot.getChatMember(chatId, userId);
        if (member.status !== "administrator" && member.status !== "creator" && !OWNERS.includes(userId)) {
            return safeSendMessage(chatId, "❌ Hanya admin grup atau pemilik bot yang dapat menggeser saldo.");
        }
    } catch (error) {
        console.error("Gagal memeriksa admin:", error);
        return safeSendMessage(chatId, "⚠️ Gagal memeriksa status admin.");
    }

    if (isNaN(jumlah) || jumlah <= 0) {
        return safeSendMessage(chatId, "⚠️ Jumlah saldo harus angka positif!");
    }
    if (nick1 === nick2) {
        return safeSendMessage(chatId, "⚠️ Tidak bisa menggeser saldo ke nama yang sama!");
    }

    try {
        const { saldo, hutang, gameHistory } = await getPreviousData(admin);
        let isLF = {};
        let isP = {};
        let userTags = {};

        const [rows] = await db.query(
            "SELECT game_data, roll, device FROM rekap_duel WHERE LOWER(admin) = LOWER(?) ORDER BY created_at DESC, id DESC LIMIT 1",
            [admin]
        );
        let gameData = rows.length > 0 && rows[0].game_data ? JSON.parse(rows[0].game_data) : [];
        let roll = rows[0]?.roll;
        let device = rows[0]?.device;

        if (!roll || !device) {
            console.warn(`ROLL atau DEVICE kosong untuk admin ${admin}: roll=${roll}, device=${device}`);
            const [fallbackRows] = await db.query(
                "SELECT roll, device FROM rekap_duel WHERE LOWER(admin) = LOWER(?) AND roll IS NOT NULL AND device IS NOT NULL ORDER BY created_at DESC, id DESC LIMIT 1",
                [admin]
            );
            if (fallbackRows.length > 0) {
                roll = fallbackRows[0].roll || roll;
                device = fallbackRows[0].device || device;
                console.log(`Menggunakan fallback: roll=${roll}, device=${device}`);
            }
        }

        gameData.forEach((game) => {
            if (game.kecil && game.besar) {
                [...game.kecil, ...game.besar].forEach(({ nama, lf }) => {
                   if (lf) isLF[nama.toLowerCase()] = true;
                });
            }
        });

        if (!saldo[nick1] || saldo[nick1] < jumlah) {
            const escapedNick1 = escapeMarkdownUnderscore(nick1);
            return safeSendMessage(chatId, `⚠️ Saldo *${escapedNick1}* tidak cukup! Saldo saat ini: ${saldo[nick1] || 0}`, { parse_mode: "Markdown" });
        }

        saldo[nick1] -= jumlah;
        if (saldo[nick1] <= 0) delete saldo[nick1];
        saldo[nick2] = (saldo[nick2] || 0) + jumlah;

        const formattedGameHistory = gameData.map(game => 
            `GAME ${game.number} : ${fmtWin(game, chatId)} | [[${game.balance < 10 ? '0' + game.balance : game.balance}]]`
        );

        const totalSaldo = Object.values(saldo).reduce((sum, v) => sum + (v > 0 ? v : 0), 0);

        const escapedAdmin = escapeMarkdownUnderscore(admin);
      let result = `\nREKAPWIN  |  @${escapedAdmin}\n\nROLL: ${roll || 'TIDAK DIKETAHUI'}\nDEVICE: ${device || 'TIDAK DIKETAHUI'}\n\n${formattedGameHistory.join("\n") || "BELUM ADA GAME"}\n\nSALDO PARA BOS💸:\n> TOTAL : (${totalSaldo})\n`;
         let saldoEntries = Object.entries(saldo).filter(([_, v]) => v > 0);
        result += saldoEntries.length
            ? saldoEntries.map(([n, v]) => `- ${escapeMarkdownUnderscore(n)}: ${v}${isP[n] ? " " : ""} ${userTags[n] || ""}`).join("\n")
            : "Belum ada yang kaya";

        result += "\n\nPENJUDI MAKSA🤣:\n";
        let hutangEntries = Object.entries(hutang).filter(([_, v]) => v < 0);
        result += hutangEntries.length
            ? hutangEntries.map(([n, v]) => `- ${escapeMarkdownUnderscore(n)}: ${v}${isLF[n] ? " " : ""}${isP[n] ? " " : ""} ${userTags[n] || ""}`).join("\n")
            : "Belum ada yang miskin";

        await db.query(
            "INSERT INTO rekap_duel (admin, hasil, game_data, roll, device, created_at) VALUES (?, ?, ?, ?, ?, datetime('now'))",
            [admin, result, JSON.stringify(gameData), roll, device]
        );

        const escapedNick1 = escapeMarkdownUnderscore(nick1);
        const escapedNick2 = escapeMarkdownUnderscore(nick2);
        const sent = await safeSendMessage(
            chatId,
            `✅ Saldo sebesar *${jumlah}* berhasil digeser dari *${escapedNick1}* ke *${escapedNick2}*!\n\n${result}`,
            { parse_mode: "Markdown" }
        );
        await bot.pinChatMessage(chatId, sent.message_id);
    } catch (error) {
        console.error("❌ ERROR:", error);
        return safeSendMessage(chatId, "⚠️ Terjadi kesalahan saat menggeser saldo!");
    }
});
onTextMode('duel', /\/lunas (.+)/i, async (msg, match) => {
    const chatId = msg.chat.id;
    const userId = msg.from.id;
    const admin = msg.from.username || msg.from.first_name;
    const inputNama = match[1].trim().toLowerCase();

    if (!msg.reply_to_message || !msg.reply_to_message.text) {
        const escapedInputNama = escapeMarkdownUnderscore(inputNama);
        return safeSendMessage(chatId, `⚠️ Gunakan perintah ini dengan *membalas pesan rekap win*! Nama: *${escapedInputNama}*`, { parse_mode: "Markdown" });
    }

    if (msg.chat.type !== "group" && msg.chat.type !== "supergroup") {
        return safeSendMessage(chatId, "❌ Perintah ini hanya dapat digunakan di grup.");
    }

    const isWhitelisted = await duelIsGroupWhitelisted(chatId);
    if (!isWhitelisted) {
        return safeSendMessage(chatId, "🚫 Grup ini belum di-whitelist.");
    }

    try {
        const member = await bot.getChatMember(chatId, userId);
        if (member.status !== "administrator" && member.status !== "creator" && !OWNERS.includes(userId)) {
            return safeSendMessage(chatId, "❌ Hanya admin grup atau pemilik bot yang dapat melunasi hutang.");
        }
    } catch (error) {
        console.error("Gagal memeriksa admin:", error);
        return safeSendMessage(chatId, "⚠️ Gagal memeriksa status admin.");
    }

    try {
        const [rows] = await db.query(
            "SELECT game_data, roll, device FROM rekap_duel WHERE LOWER(admin) = LOWER(?) ORDER BY created_at DESC, id DESC LIMIT 1",
            [admin]
        );
        if (rows.length === 0) {
            return safeSendMessage(chatId, "⚠️ Tidak ada data rekap duel yang ditemukan.");
        }

        let gameData = rows[0].game_data ? JSON.parse(rows[0].game_data) : [];
        let roll = rows[0].roll;
        let device = rows[0].device;

        if (!roll || !device) {
            console.warn(`ROLL atau DEVICE kosong untuk admin ${admin}: roll=${roll}, device=${device}`);
            const [fallbackRows] = await db.query(
                "SELECT roll, device FROM rekap_duel WHERE LOWER(admin) = LOWER(?) AND roll IS NOT NULL AND device IS NOT NULL ORDER BY created_at DESC, id DESC LIMIT 1",
                [admin]
            );
            if (fallbackRows.length > 0) {
                roll = fallbackRows[0].roll || roll;
                device = fallbackRows[0].device || device;
                console.log(`Menggunakan fallback: roll=${roll}, device=${device}`);
            }
        }

        const { saldo, hutang, gameHistory } = await getPreviousData(admin);
        let isLF = {};
        let isP = {};
        let userTags = {};

        gameData.forEach((game) => {
            if (game.kecil && game.besar) {
                [...game.kecil, ...game.besar].forEach(({ nama, lf }) => {
                   if (lf) isLF[nama.toLowerCase()] = true;
                });
            }
        });

        const rekapText = msg.reply_to_message.text;
        const lines = rekapText.split("\n");
        let insideHutang = false;
        let deleted = [];
        const newLines = [];

        for (let l of lines) {
          if (l.includes("PENJUDI MAKSA🤣:")) {
                insideHutang = true;
                newLines.push(l);
                continue;
            }
            if (insideHutang && l.startsWith("- ")) {
                const nama = l.slice(2).split(":")[0].trim().toLowerCase();
                if (nama === inputNama) {
                    deleted.push(nama);
                    delete hutang[nama];
                    continue;
                }
            }
            if (insideHutang && !l.startsWith("- ") && l.trim() !== "") {
                insideHutang = false;
            }
            newLines.push(l);
        }

        if (!deleted.length) {
            const escapedInputNama = escapeMarkdownUnderscore(inputNama);
            return safeSendMessage(chatId, `❌ Tidak ditemukan hutang atas nama: *${escapedInputNama}*.`, { parse_mode: "Markdown" });
        }

        const adaHutangTersisa = newLines.some(line => line.startsWith("- ") && newLines.indexOf(line) > newLines.indexOf("💳 HUTANG ORG SUSAH"));
        if (!adaHutangTersisa) {
            const idx = newLines.findIndex(l => l.includes("💳 HUTANG ORG SUSAH"));
            newLines.splice(idx + 1, 0, "Belum ada yang miskin");
        }

        const formattedGameHistory = gameData.map(game => 
            `GAME ${game.number} : ${fmtWin(game, chatId)} | [[${game.balance < 10 ? '0' + game.balance : game.balance}]]`
        );

        const totalSaldo = Object.values(saldo).reduce((sum, v) => sum + (v > 0 ? v : 0), 0);

        const escapedAdmin = escapeMarkdownUnderscore(admin);
      let result = `\nREKAPWIN  |  @${escapedAdmin}\n\nROLL: ${roll || 'TIDAK DIKETAHUI'}\nDEVICE: ${device || 'TIDAK DIKETAHUI'}\n\n${formattedGameHistory.join("\n") || "BELUM ADA GAME"}\n\nSALDO PARA BOS💸:\n> TOTAL : (${totalSaldo})\n`;
       let saldoEntries = Object.entries(saldo).filter(([_, v]) => v > 0);
        result += saldoEntries.length
            ? saldoEntries.map(([n, v]) => `- ${escapeMarkdownUnderscore(n)}: ${v}${isP[n] ? " " : ""} ${userTags[n] || ""}`).join("\n")
            : "Belum ada yang kaya";

        result += "\n\nPENJUDI MAKSA🤣:\n";
        let hutangEntries = Object.entries(hutang).filter(([_, v]) => v < 0);
        result += hutangEntries.length
            ? hutangEntries.map(([n, v]) => `- ${escapeMarkdownUnderscore(n)}: ${v}${isLF[n] ? " " : ""}${isP[n] ? " " : ""} ${userTags[n] || ""}`).join("\n")
            : "Belum ada yang miskin";

        await db.query(
            "UPDATE rekap_duel SET hasil = ?, game_data = ?, roll = ?, device = ? WHERE LOWER(admin) = LOWER(?) AND id = (SELECT id FROM rekap_duel WHERE LOWER(admin) = LOWER(?) ORDER BY created_at DESC, id DESC LIMIT 1)",
            [result, JSON.stringify(gameData), roll, device, admin, admin]
        );

        const escapedDeleted = deleted.map(n => `✅ ${escapeMarkdownUnderscore(n)}`);
        const display = escapedDeleted.join("\n");
        const sent = await safeSendMessage(chatId, `${display}\n\n${result}`, { parse_mode: "Markdown" });
        await bot.pinChatMessage(chatId, sent.message_id);
    } catch (error) {
        console.error("❌ ERROR:", error);
        safeSendMessage(chatId, "⚠️ Terjadi kesalahan saat melunasi hutang!");
    }
});
onTextMode('duel', /\/wd/, async (msg) => {
    const chatId = msg.chat.id;
    const userId = msg.from.id;
    const admin = msg.from.username || msg.from.first_name;

    if (msg.chat.type !== "group" && msg.chat.type !== "supergroup") {
        return safeSendMessage(chatId, "❌ Perintah ini hanya dapat digunakan di grup.");
    }

    const isWhitelisted = await duelIsGroupWhitelisted(chatId);
    if (!isWhitelisted) {
        return safeSendMessage(chatId, "🚫 Grup ini belum di-whitelist.");
    }

    try {
        const member = await bot.getChatMember(chatId, userId);
        if (member.status !== "administrator" && member.status !== "creator" && !OWNERS.includes(userId)) {
            return safeSendMessage(chatId, "❌ Hanya admin grup atau pemilik bot yang dapat menggunakan perintah ini.");
        }
    } catch (error) {
        console.error("Gagal memeriksa admin:", error);
        return safeSendMessage(chatId, "⚠️ Gagal memeriksa status admin.");
    }

    try {
        const { saldo } = await getPreviousData(admin);

        for (let nama in saldo) {
            if (saldo[nama] > 0) {
            }
        }

        for (let nama in saldo) {
            if (saldo[nama] <= 0) {
                delete saldo[nama];
            }
        }

        const totalSaldo = Object.values(saldo).reduce((a, b) => a + b, 0);

        let result = `SALDO PARA BOS💸\n> TOTAL : (${totalSaldo})\n`;
        const saldoEntries = Object.entries(saldo);
        result += saldoEntries.length
            ? saldoEntries.map(([n, v]) => `- ${escapeMarkdownUnderscore(n)}: ${v}`).join("\n")
            : "Belum ada yang kaya";

        await safeSendMessage(chatId, result, { parse_mode: "Markdown" });
    } catch (error) {
        console.error("❌ ERROR:", error);
        safeSendMessage(chatId, "⚠️ Terjadi kesalahan saat menjalankan /wd!");
    }
});
onTextMode('duel', /\/resetlw/, async (msg) => {
    const chatId = msg.chat.id;
    const userId = msg.from.id;
    const admin = msg.from.username ? msg.from.username.replace(/^@/, '') : msg.from.first_name;

    const opts = {
        reply_markup: {
            inline_keyboard: [
                [
                    { text: "✅ Yes", callback_data: `confirm_resetlw_${userId}` },
                    { text: "❌ No", callback_data: `cancel_resetlw_${userId}` }
                ]
            ]
        },
        parse_mode: "Markdown"
    };

    try {
        // Fetch game data before resetting
        const [rows] = await db.query(
            "SELECT game_data FROM rekap_duel WHERE LOWER(admin) = LOWER(?) ORDER BY created_at DESC, id DESC LIMIT 1",
            [admin]
        );

        let profitMessage = "";
        if (rows.length > 0 && rows[0].game_data) {
            const gameData = JSON.parse(rows[0].game_data || "[]");
            profitMessage = await calculateResetLWProfit(admin, gameData, chatId);
        } else {
            profitMessage = "⚠️ Tidak ada data game untuk dihitung!";
        }

        // Send profit summary to admin's private chat
        try {
            await bot.sendMessage(userId, `Game data untuk @${admin}:\n${profitMessage}`, {
                parse_mode: "Markdown"
            });
            await safeSendMessage(chatId, `⚠️ Anda yakin ingin mereset LW?`, opts);
        } catch (error) {
            console.error("❌ ERROR sending private message:", error);
            await safeSendMessage(chatId, `⚠️ Anda yakin ingin mereset LW?\n\n${profitMessage}\n\n⚠️ Gagal mengirim ke chat pribadi, silakan cek manual!`, opts);
        }
    } catch (error) {
        console.error("❌ ERROR in /resetlw:", error);
        await safeSendMessage(chatId, "⚠️ Terjadi kesalahan saat mempersiapkan reset LW!");
    }
});
botOnMode('duel', "callback_query", async (callbackQuery) => {
    const data = callbackQuery.data;
    const fromId = callbackQuery.from.id;
    const chatId = callbackQuery.message.chat.id;
    const messageId = callbackQuery.message.message_id;
    const admin = callbackQuery.from.username ? callbackQuery.from.username.replace(/^@/, '') : callbackQuery.from.first_name;

    if (data.startsWith("confirm_resetlw_") || data.startsWith("cancel_resetlw_")) {
        const targetId = parseInt(data.split("_")[2]);

        if (fromId !== targetId) {
            return bot.answerCallbackQuery(callbackQuery.id, {
                text: "Lu siapa goblok, sok asik mencet-mencet",
                show_alert: false
            });
        }

        if (data.startsWith("confirm_resetlw_")) {
            try {
                const [rows] = await db.query(
                    "SELECT game_data FROM rekap_duel WHERE LOWER(admin) = LOWER(?) ORDER BY created_at DESC, id DESC LIMIT 1",
                    [admin]
                );

                let profitMessage = "";
                if (rows.length > 0 && rows[0].game_data) {
                    const gameData = JSON.parse(rows[0].game_data || "[]");
                    profitMessage = await calculateResetLWProfit(admin, gameData, chatId);
                } else {
                    profitMessage = "⚠️ Tidak ada data game untuk dihitung!";
                }
                await db.query("DELETE FROM rekap_duel WHERE LOWER(admin) = LOWER(?)", [admin]);
                try {
                    await bot.sendMessage(fromId, `Game data final untuk @${admin}:\n${profitMessage}`, {
                        parse_mode: "Markdown"
                    });
                    await bot.editMessageText(
                        `✅ Rekap duel berhasil direset untuk admin: ${admin}`,
                        {
                            chat_id: chatId,
                            message_id: messageId,
                            parse_mode: "Markdown"
                        }
                    );
                } catch (error) {
                    console.error("❌ ERROR sending final private message:", error);
                    await bot.editMessageText(
                        `${profitMessage}\n\n✅ Rekap duel berhasil direset untuk admin: ${admin}\n\n⚠️ Gagal mengirim ke chat pribadi, silakan cek manual!`,
                        {
                            chat_id: chatId,
                            message_id: messageId,
                            parse_mode: "Markdown"
                        }
                    );
                }
            } catch (error) {
                console.error("❌ ERROR in confirm_resetlw:", error);
                await bot.editMessageText("⚠️ Terjadi kesalahan dalam mereset rekap duel!", {
                    chat_id: chatId,
                    message_id: messageId
                });
            }
        }

        if (data.startsWith("cancel_resetlw_")) {
            await bot.editMessageText("❎ Reset dibatalkan.", {
                chat_id: chatId,
                message_id: messageId
            });
        }
    }
});
onTextMode('duel', /\/lanjut/, async (msg) => {
    const chatId = msg.chat.id;
    const reply = msg.reply_to_message;

    const username = msg.from.username;
    if (!username) {
        return safeSendMessage(chatId, "⚠️ Akun kamu tidak memiliki username. Harap atur username Telegram kamu terlebih dahulu.");
    }

    if (!reply || !reply.text) {
        return safeSendMessage(chatId, "⚠️ Mohon reply ke pesan rekap yang ingin dilanjutkan.");
    }

    const rawText = reply.text;

    // Target harus pemilik rekap yang dibalas, bukan username pengirim /lanjut.
    const headerAdmin = rawText.match(/REKAPWIN\s*\|\s*@([^\s*]+)/i);
    const adminTarget = (headerAdmin ? headerAdmin[1] : username).replace(/^@/, '').toLowerCase();

    try {
        const rollMatch = rawText.match(/ROLL:\s*(.+)/i);
        const deviceMatch = rawText.match(/DEVICE:\s*(.+)/i);
        if (!rollMatch || !deviceMatch) {
            return safeSendMessage(chatId, "⚠️ Harap sertakan ROLL dan DEVICE dalam pesan.");
        }

        const roll = rollMatch[1].trim();
        const device = deviceMatch[1].trim();

        // Skor opsional: /m1only menyimpan rekap tanpa "2-0"/"2-1".
        const gameRegex = /GAME\s*(\d+)\s*:\s*([BK])(?:\s+(\d-\d))?[^\d]*?(\d{1,4})/gi;
        const gameData = [];
        let matchGame;
        while ((matchGame = gameRegex.exec(rawText)) !== null) {
            const [_, num, winner, score, amount] = matchGame;
            gameData.push({
                number: parseInt(num),
                winner,
                score: score || null,
                balance: parseInt(amount),
                kecil: [],
                besar: []
            });
        }

        if (gameData.length === 0) {
            return safeSendMessage(chatId, "⚠️ Tidak ada data GAME yang bisa diproses.");
        }

        const saldo = {};
        const hutang = {};
        const saldoHutangRegex = /-\s*([\w.@]+):\s*(-?\d+)/g;
        let sm;
        while ((sm = saldoHutangRegex.exec(rawText)) !== null) {
            const [_, nama, jumlahStr] = sm;
            const jumlah = parseInt(jumlahStr);
            if (jumlah < 0) {
                hutang[nama.toLowerCase()] = jumlah;
            } else {
                saldo[nama.toLowerCase()] = jumlah;
            }
        }

        // Cari baris rekap milik user dengan perbandingan case-insensitive.
        // Data lama disimpan dengan admin apa adanya (bisa huruf besar), sedangkan /lanjut memakai huruf kecil.
        const [existingRows] = await db.query(
            "SELECT id, admin, game_data FROM rekap_duel WHERE LOWER(admin) = ? ORDER BY created_at DESC, id DESC LIMIT 1",
            [adminTarget]
        );
        if (existingRows.length === 0) {
            return safeSendMessage(chatId, `⚠️ Tidak ada data rekap untuk @${adminTarget}.`);
        }
        const targetRow = existingRows[0];
        let existingGames = [];
        try { existingGames = targetRow.game_data ? JSON.parse(targetRow.game_data) : []; }
        catch (e) { console.warn('game_data lama tidak valid:', e.message); }

        for (const g of gameData) {
            const old = existingGames.find(x => x.number === g.number);
            if (old) {
                g.kecil = old.kecil || [];
                g.besar = old.besar || [];
                g.score = g.score || old.score;
            }
            if (!g.score) g.score = '1-0';
        }

        const totalSaldo = Object.values(saldo).reduce((a, b) => a + b, 0);

        // Format hasil baru
        const formattedGames = gameData.map(g =>
            `GAME ${g.number} : ${fmtWin(g, chatId)} | [[${g.balance < 10 ? '0' + g.balance : g.balance}]]`
        );

        let result = `\nREKAPWIN  |  @${targetRow.admin || adminTarget}\n\nROLL: ${roll}\nDEVICE: ${device}\n\n${formattedGames.join("\n")}\n\nSALDO PARA BOS💸:\n> TOTAL : (${totalSaldo})\n`;
        const saldoLines = Object.entries(saldo).map(([n, v]) => `- ${escapeMarkdownUnderscore(n)}: ${v}`);
        result += saldoLines.length ? saldoLines.join("\n") : "Belum ada yang kaya";

        result += "\n\nPENJUDI MAKSA🤣:\n";
        const hutangLines = Object.entries(hutang).map(([n, v]) => `- ${escapeMarkdownUnderscore(n)}: ${v}`);
        result += hutangLines.length ? hutangLines.join("\n") : "Belum ada yang miskin.";

        // Lanjutkan data yang sama: update baris lama, jangan DELETE + INSERT.
        await db.query(
            "UPDATE rekap_duel SET hasil = ?, game_data = ?, roll = ?, device = ? WHERE id = ?",
            [result, JSON.stringify(gameData), roll, device, targetRow.id]
        );

        const sent = await safeSendMessage(chatId, `✅ Data kamu (@${targetRow.admin || adminTarget}) berhasil diganti!\n\n${result}`, {
            parse_mode: "Markdown"
        });

        await bot.pinChatMessage(chatId, sent.message_id);

    } catch (err) {
        console.error("❌ ERROR /lanjut:", err);
        return safeSendMessage(chatId, "⚠️ Terjadi kesalahan saat memproses /lanjut.");
    }
});
onTextMode('duel', /\/cn\s+(\S+)\s+(\S+)/, async (msg, match) => {
    const chatId = msg.chat.id;
    const oldName = match[1].toLowerCase();
    const newName = match[2].toLowerCase();
    const userId = msg.from.id;
    const admin = msg.from.username || msg.from.first_name;

    if (oldName === newName) {
        return safeSendMessage(chatId, "⚠️ Nama lama dan baru tidak boleh sama.");
    }

    if (msg.chat.type !== "group" && msg.chat.type !== "supergroup") {
        return safeSendMessage(chatId, "❌ Perintah ini hanya dapat digunakan di grup.");
    }

    const isWhitelisted = await duelIsGroupWhitelisted(chatId);
    if (!isWhitelisted) {
        return safeSendMessage(chatId, "🚫 Grup ini belum di-whitelist.");
    }

    try {
        const member = await bot.getChatMember(chatId, userId);
        if (member.status !== "administrator" && member.status !== "creator" && !OWNERS.includes(userId)) {
            return safeSendMessage(chatId, "❌ Hanya admin grup atau pemilik bot yang dapat mengganti nama.");
        }
    } catch (error) {
        console.error("Gagal verifikasi admin:", error);
        return safeSendMessage(chatId, "⚠️ Gagal memverifikasi status admin.");
    }

    try {
        const [rows] = await db.query(
            "SELECT id, hasil, game_data, roll, device FROM rekap_duel WHERE LOWER(admin) = LOWER(?) ORDER BY created_at DESC, id DESC LIMIT 1",
            [admin]
        );

        if (rows.length === 0) {
            return safeSendMessage(chatId, "⚠️ Tidak ditemukan data rekap untuk admin ini.");
        }

        const { id, hasil, game_data, roll, device } = rows[0];
        let updatedGameData = JSON.parse(game_data || "[]");

        // cn di game_data
        updatedGameData = updatedGameData.map(game => {
            const updateList = (list) =>
                list.map(entry => ({
                    ...entry,
                    nama: entry.nama.toLowerCase() === oldName ? newName : entry.nama
                }));
            return {
                ...game,
                kecil: updateList(game.kecil || []),
                besar: updateList(game.besar || [])
            };
        });

        // cn nama lw
        const regexReplaceName = new RegExp(`-\\s*${oldName}:`, 'gi');
        const updatedHasil = hasil.replace(regexReplaceName, `- ${newName}:`);

        // Update db
        await db.query(
            "UPDATE rekap_duel SET hasil = ?, game_data = ? WHERE id = ?",
            [updatedHasil, JSON.stringify(updatedGameData), id]
        );

        return safeSendMessage(chatId, `✅ Nama *${oldName}* berhasil diganti menjadi *${newName}*.`, {
            parse_mode: "Markdown"
        });

    } catch (err) {
        console.error("❌ ERROR /cn:", err);
        return safeSendMessage(chatId, "⚠️ Terjadi kesalahan saat mengganti nama.");
    }
});
let duelGroupStatus = {};

function duelSaveGroupStatus(data) {
    console.log('Status grup disimpan:', data);
}

onTextMode('duel', /\/nolink/, (msg) => {
    const chatId = msg.chat.id;

    if (msg.chat.type !== 'group' && msg.chat.type !== 'supergroup') {
        return safeSendMessage(chatId, 'Perintah ini hanya dapat digunakan di grup.');
    }

    const groupName = msg.chat.title;

    if (duelGroupStatus[chatId]) {
        duelGroupStatus[chatId].enabled = false;
        safeSendMessage(chatId, 'Fitur nolink dinonaktifkan.');
        delete duelGroupStatus[chatId];
    } else {
        duelGroupStatus[chatId] = { enabled: true, name: groupName };
        safeSendMessage(chatId, 'Fitur nolink diaktifkan.');
    }

    duelSaveGroupStatus(duelGroupStatus);
});

botOnMode('duel', 'message', (msg) => {
    const chatId = msg.chat.id;
    const text = msg.text || msg.caption || '';

    if (duelGroupStatus[chatId] && duelGroupStatus[chatId].enabled) {
        const linkRegex = /(https?:\/\/[^\s]+|www\.[^\s]+|t\.me\/[^\s]+)/i;

        const foundLinkInText = linkRegex.test(text);

        const entities = msg.entities || msg.caption_entities || [];
        const foundLinkInEntity = entities.some(entity => entity.type === 'url' || entity.type === 'text_link');

        if (foundLinkInText || foundLinkInEntity) {
            if (msg.from && msg.from.is_bot) {
                return;
            }

            bot.deleteMessage(chatId, msg.message_id).catch((err) => {
                console.error(`Failed to delete message: ${err.message}`);
            });
        }
    }
});

onTextMode('duel', /\/status/, (msg) => {
    const chatId = msg.chat.id;
    const groupData = duelGroupStatus[chatId];

    if (groupData) {
        const response = `Grup: ${groupData.name}\nStatus Nolink: ${groupData.enabled ? 'Aktif' : 'Nonaktif'}`;
        safeSendMessage(chatId, response);
    } else {
        safeSendMessage(chatId, 'Grup ini belum memiliki status nolink.');
    }
});
onTextMode('duel', /\/tag(?:\s+(\w+))?/, async (msg, match) => {
    const chatId = msg.chat.id;
    const keyword = match[1]?.toLowerCase(); // bisa undefined kalau /tag saja

    try {
        const admins = await bot.getChatAdministrators(chatId);

        let matchedAdmins = admins;
        if (keyword) {
            matchedAdmins = admins.filter(admin => {
                const title = (admin.custom_title || '').toLowerCase();
                return title.includes(keyword);
            });

            if (matchedAdmins.length === 0) {
                return safeSendMessage(chatId, `❌ Tidak ada admin dengan title mengandung *${keyword}*`, { parse_mode: "Markdown" });
            }
        }

        const tags = matchedAdmins.map(admin =>
            admin.user.username ? `@${admin.user.username}` : `[${admin.user.first_name}](tg://user?id=${admin.user.id})`
        );

        const header = keyword 
            ? `📢 Menandai admin dengan title *${keyword}*:` 
            : `📢 Menandai *semua admin* grup:`;

        return safeSendMessage(chatId, `${header}\n\n${tags.join(" ")}`, { parse_mode: "Markdown" });

    } catch (err) {
        console.error("❌ ERROR:", err);
        return safeSendMessage(chatId, "⚠️ Gagal mengambil daftar admin. Pastikan bot adalah admin grup.");
    }
});

async function requireAutoListAdmin(msg) {
    if (msg.chat.type !== 'group' && msg.chat.type !== 'supergroup') {
        await safeSendMessage(msg.chat.id, '❌ Autolist hanya untuk grup.');
        return false;
    }
    if (OWNERS.includes(msg.from.id)) return true;
    if (await isUserAdmin(msg.chat.id, msg.from.id)) return true;
    await safeSendMessage(msg.chat.id, '❌ Hanya admin grup yang dapat mengatur autolist.');
    return false;
}

onTextMode('duel', /^\/autolist(?:\s+([\s\S]*))?$/i, async (msg, match) => {
    const chatId = msg.chat.id;
    if (!await requireAutoListAdmin(msg)) return;

    const arg = (match[1] || '').trim();
    const parts = arg ? arg.split(/\s+/) : [];
    const sub = (parts[0] || '').toLowerCase();

    try {
        if (sub === 'add') {
            if (parts.length < 3) {
                return safeSendMessage(chatId, '⚠️ Format: /autolist add @username nickname\nContoh: /autolist add @dipZstUr dipZstUr');
            }
            const userKey = autoListUserKey(parts[1]);
            const nickname = parts.slice(2).join(' ').trim();
            const nicknameKey = nickname.toLowerCase();
            await db.query(
                `INSERT INTO autolist_members (chat_id, user_key, nickname, nickname_key) VALUES (?, ?, ?, ?)
                 ON CONFLICT(chat_id, user_key) DO UPDATE SET nickname = excluded.nickname, nickname_key = excluded.nickname_key`,
                [chatId, userKey, nickname, nicknameKey]
            );
            return safeSendMessage(chatId, `✅ Autolist: ${parts[1]} -> *${nickname}*`, { parse_mode: 'Markdown' });
        }

        if (sub === 'del') {
            if (parts.length < 2) return safeSendMessage(chatId, '⚠️ Format: /autolist del @username');
            const userKey = autoListUserKey(parts[1]);
            const [res] = await db.query('DELETE FROM autolist_members WHERE chat_id = ? AND user_key = ?', [chatId, userKey]);
            return safeSendMessage(chatId, res.affectedRows ? '✅ Data autolist dihapus.' : '⚠️ Data autolist tidak ditemukan.');
        }

        if (sub === 'list') {
            const [rows] = await db.query('SELECT user_key, nickname FROM autolist_members WHERE chat_id = ? ORDER BY nickname', [chatId]);
            const text = rows.length
                ? rows.map(r => `- ${r.user_key.replace(/^u:/, '@').replace(/^id:/, 'ID ')} -> ${r.nickname}`).join('\n')
                : 'Belum ada pemain terdaftar.';
            return safeSendMessage(chatId, `📋 Autolist grup ini:\n${text}`);
        }

        if (sub === 'stop') {
            const session = autoListSessions.get(chatId);
            if (!session) return safeSendMessage(chatId, '⚠️ Tidak ada autolist aktif.');
            clearTimeout(session.timer);
            autoListSessions.delete(chatId);
            return safeSendMessage(chatId, '🛑 Autolist dihentikan.');
        }

        if (arg && !parseAutoListDuration(arg)) {
            return safeSendMessage(chatId, '⚠️ Durasi tidak dikenal. Contoh: /autolist 1m, /autolist 5m, /autolist 10m, /autolist 30s');
        }

        const previous = autoListSessions.get(chatId);
        if (previous) clearTimeout(previous.timer);
        const ms = parseAutoListDuration(arg) || AUTOLIST_DEFAULT_MS;
        const session = { entries: new Map(), timer: null };
        session.timer = setTimeout(() => {
            finishAutoList(chatId, session).catch(err => console.error('❌ Autolist finish:', err));
        }, ms);
        autoListSessions.set(chatId, session);
        const label = Math.round(ms / 1000) === 60 ? '1m' : ms >= 60000 ? `${ms / 60000}m` : `${ms / 1000}s`;
        return safeSendMessage(chatId, `⏱ Autolist dibuka ${label}. Pemain terdaftar kirim K 20 / B 20. Taruhan terakhir menggantikan yang lama.`);
    } catch (err) {
        console.error('❌ ERROR /autolist:', err);
        return safeSendMessage(chatId, '⚠️ Gagal mengatur autolist. Cek ejaan nickname (tidak boleh duplikat).');
    }
});

onTextMode('duel', /^\s*([KB])\s+(\d+)\s*$/i, async (msg, match) => {
    const chatId = msg.chat.id;
    const session = autoListSessions.get(chatId);
    if (!session) return;

    const nickname = await getAutoListNickname(chatId, msg.from);
    if (!nickname) return;

    const team = match[1].toUpperCase();
    const amount = parseInt(match[2], 10);
    session.entries.set(nickname.toLowerCase(), { nickname, team, amount });

    await safeSendMessage(
        chatId,
        `✅ ${nickname} masuk list *${team} ${amount}*`,
        { parse_mode: 'Markdown', reply_to_message_id: msg.message_id }
    );
});

onTextMode('duel', /^\/m1only(?:\s+(on|off))?$/i, async (msg, match) => {
    const chatId = msg.chat.id;
    const userId = msg.from.id;

    if (msg.chat.type !== 'group' && msg.chat.type !== 'supergroup') {
        return safeSendMessage(chatId, '❌ Perintah ini hanya dapat digunakan di grup.');
    }

    const isOwner = OWNERS.includes(userId);
    let isAdmin = false;
    if (isOwner) isAdmin = true;
    else if (msg.chat.type === 'group' || msg.chat.type === 'supergroup') isAdmin = await isUserAdmin(chatId, userId);
    if (!isAdmin) return safeSendMessage(chatId, '❌ Hanya pemilik bot atau admin grup yang bisa mengubah mode.');

    const arg = match[1] ? match[1].toLowerCase() : null;
    const next = arg ? arg === 'on' : !getM1Only(chatId);
    setM1Only(chatId, next);

    return safeSendMessage(chatId, next
        ? '✅ Mode *M1 ONLY* aktif. Rekap hanya menampilkan pemenang, tanpa skor 2-0/2-1.'
        : '❎ Mode *M1 ONLY* nonaktif. Skor 2-0/2-1 kembali ditampilkan.', { parse_mode: 'Markdown' });
});

onTextMode('duel', /\/help/i, async (msg) => {
    const chatId = msg.chat.id;
    const userId = msg.from.id;
const isWhitelisted = await duelIsGroupWhitelisted(chatId);
    if (!isWhitelisted) {
        return safeSendMessage(chatId, "🚫 Grup ini belum di-whitelist.");
    }

    try {
        const member = await bot.getChatMember(chatId, userId);
        if (member.status !== "administrator" && member.status !== "creator") {
            return safeSendMessage(chatId, "❌ Hanya admin grup yang dapat mengakses");
        }
    } catch (error) {
        console.error("Gagal memeriksa admin:", error);
        return safeSendMessage(chatId, "⚠️ Gagal memeriksa status admin.");
    }
    
    if (msg.chat.type !== "group" && msg.chat.type !== "supergroup") {
        return safeSendMessage(chatId, "❌ Perintah ini hanya dapat digunakan di grup.");
    }

    try {
        const helpMessage = `
*Command prompt Bot Duelan*

- */rekapwin*  
  Menampilkan rekap kemenangan per game.

- */rekap_total*  
  Rekap list anda.

- */m1only*  
  Hanya tampilkan pemenang, tanpa skor 2-0/2-1.

- */autolist [1m|5m|10m]*  
  Buka autolist. Pemain terdaftar kirim K 20 / B 20; taruhan terakhir menggantikan yang lama.

- */autolist add @username [nickname]*  
  Daftarkan pemain untuk autolist. Contoh: \`/autolist add @dipZstUr dipZstUr\`.

- */autolist del @username* / */autolist list* / */autolist stop*  
  Hapus pemain, lihat daftar pemain, atau hentikan autolist.

- */lunas [nama]*  
  Melunasi hutang pemain lf. Contoh: \`/lunas zarz\`.

- */tambah [nama] [nominal]*  
  Menambah saldo ke rekap. Contoh:  \`/tambah fly 10\`.

- */kurangi [nama] [nominal]*  
  Kurangi saldo ke rekap. Contoh:  \`/kurangi zarz 10\`.

- */ganti*  
  ganti roll dan device.
  
- */geser [nama pemberi] [nama penerima] [nominal]*  
  Memindahkan saldo dari satu pemain ke pemain lain. Contoh:  \`/geser zarz fly 10\`.

- */hapusgame [nomor]*  
  Menghapus game tertentu dari rekap berdasarkan nomor game.

- */wd*
  Gunakan saat ingin withdraw seluruh saldo dengan cut 1

- */resetlw*  
  Mereset semua data duel, termasuk saldo, hutang, dan riwayat game.

- */nolink /status*
  Antilink grub, untuk nonaktifkan lagi /nolink /status

⚠️ *Note*: 
- Pastikan format perintah sesuai untuk menghindari error.
- selain command */resetlw, */tambah, */geser harus reply ke pesan bot yang sudah di */rekapwin

Gunakan perintah dengan bijak! Jika perlu bantuan lebih lanjut, hubungi developer @flyqv & @dipZstUr.
        `;

        await safeSendMessage(chatId, helpMessage, { parse_mode: "Markdown" });
    } catch (error) {
        console.error("❌ ERROR di /help:", error);
        safeSendMessage(chatId, "⚠️ Terjadi kesalahan saat menampilkan bantuan!");
    }
});

};
