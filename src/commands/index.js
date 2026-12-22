'use strict';

const control = require('./control');
const betting = require('./betting');
const recap = require('./recap');
const alias = require('./alias');
const access = require('./access');
const roll = require('./roll');
const broadcast = require('./broadcast');

function entry(name, handler, meta) {
  return { name, handler, ...meta };
}

const COMMANDS = [
  entry('on', control.on, { description: 'Mulai/lanjutkan ronde dan aktifkan taruhan', input: '.on', permission: 'admin', output: 'Konfirmasi dengan nomor ronde aktif', dependencies: 'group_settings, betting_rounds', unresolved: 'Jika ronde sudah terbuka saat .on, perilaku dianggap idempoten (dilanjutkan).' }),
  entry('off', control.off, { description: 'Nonaktifkan bot di grup ini', input: '.off', permission: 'admin', output: 'Konfirmasi jeda', dependencies: 'group_settings', unresolved: 'Tidak ada' }),
  entry('stop', control.stop, { description: 'Hentikan bot dan tutup ronde aktif', input: '.stop', permission: 'admin', output: 'Konfirmasi penghentian', dependencies: 'group_settings, betting_rounds', unresolved: 'Perbedaan .off dan .stop dianggap: .off menjeda, .stop menutup ronde.' }),
  entry('status', control.status, { description: 'Tampilkan status bot grup saat ini', input: '.status', permission: 'pengguna', output: 'Blok STATUS BOT berisi grup, status, ronde, total, dan selisih', dependencies: 'group_settings, betting_rounds, betting_entries', unresolved: 'Tidak ada' }),
  entry('autors', control.autors, { description: 'Aktifkan atau nonaktifkan reset pin otomatis', input: '.autors on|off', permission: 'admin', output: 'Konfirmasi pengaturan', dependencies: 'group_settings', unresolved: 'Pemicu dan waktu reset pin tidak ditentukan; hanya bendera yang disimpan.' }),
  entry('ping', control.ping, { description: 'Cek waktu respons', input: '.ping', permission: 'pengguna', output: 'Pong dengan waktu terukur dalam milidetik', dependencies: 'Telegram adapter', unresolved: 'Tidak ada' }),
  entry('id', control.id, { description: 'Tampilkan ID Telegram yang relevan', input: '.id', permission: 'pengguna', output: 'ID chat, ID pengirim, ID pengguna/pesan yang dibalas jika ada', dependencies: 'Telegram event', unresolved: 'Tidak ada' }),
  entry('tutor', control.tutor, { description: 'Tampilkan dokumentasi seluruh perintah', input: '.tutor', permission: 'pengguna', output: 'Daftar perintah lengkap dengan format dan izin', dependencies: 'command registry', unresolved: 'Tidak ada' }),

  entry('list', betting.list, { description: 'Tampilkan daftar taruhan K/B saat ini', input: '.list', permission: 'pengguna', output: 'Daftar K/B dikelompokkan, total, selisih, status tutup, dan penanda P', dependencies: 'betting_entries, aliases', unresolved: 'Tata letak referensi pasti tidak diketahui; tata letak mengikuti contoh spesifikasi.' }),
  entry('rs', betting.rs, { description: 'Reset daftar saat ini', input: '.rs', permission: 'admin', output: 'Konfirmasi reset; simpan salinan untuk undo', dependencies: 'betting_entries, round_snapshots', unresolved: 'Referensi mungkin menghapus kolom berbeda; saat ini entri dihapus dan sisi dibuka kembali.' }),
  entry('undo', betting.undo, { description: 'Kembalikan daftar ke kondisi sebelumnya', input: '.undo', permission: 'admin', output: 'Konfirmasi pemulihan', dependencies: 'round_snapshots', unresolved: 'Kedalaman tumpukan referensi tidak diketahui; implementasi satu langkah per tumpukan salinan.' }),
  entry('undors', betting.undors, { description: 'Alias untuk .undo', input: '.undors', permission: 'admin', output: 'Konfirmasi pemulihan', dependencies: 'round_snapshots', unresolved: 'Tidak ada' }),
  entry('rk', betting.rk, { description: 'Hitung total K, total B, dan selisihnya', input: '.rk', permission: 'pengguna', output: 'Total K, total B, selisih', dependencies: 'betting_entries', unresolved: 'Tidak ada' }),
  entry('ck', betting.ck, { description: 'Tutup taruhan K', input: '.ck', permission: 'admin', output: 'Konfirmasi penutupan', dependencies: 'betting_rounds', unresolved: 'Tidak ada' }),
  entry('cb', betting.cb, { description: 'Tutup taruhan B', input: '.cb', permission: 'admin', output: 'Konfirmasi penutupan', dependencies: 'betting_rounds', unresolved: 'Tidak ada' }),
  entry('ok', betting.ok, { description: 'Buka kembali kedua sisi', input: '.ok', permission: 'admin', output: 'Konfirmasi pembukaan kembali', dependencies: 'betting_rounds', unresolved: 'Tidak ada' }),
  entry('perak', betting.perak, { description: 'Atur pengali satuan menjadi 1 = 1.000', input: '.perak', permission: 'admin', output: 'Konfirmasi mode', dependencies: 'group_settings', unresolved: 'Entri lama dianggap tidak dihitung ulang; entri baru memakai pengali baru.' }),
  entry('nonperak', betting.nonperak, { description: 'Atur pengali satuan menjadi 1 = 1', input: '.nonperak', permission: 'admin', output: 'Konfirmasi mode', dependencies: 'group_settings', unresolved: 'Lihat .perak.' }),
  entry('batalr', betting.batalr, { description: 'Jeda pemrosesan roll', input: '.batalr', permission: 'admin', output: 'Konfirmasi jeda', dependencies: 'group_settings', unresolved: 'Tidak ada' }),
  entry('lanjutr', betting.lanjutr, { description: 'Lanjutkan pemrosesan roll', input: '.lanjutr', permission: 'admin', output: 'Konfirmasi lanjutan', dependencies: 'group_settings', unresolved: 'Tidak ada' }),

  entry('sk', betting.sk, { description: 'Tambah pemain dengan jumlah K (balas pesan)', input: '.sk N (balas pesan)', permission: 'admin', output: 'Konfirmasi taruhan', dependencies: 'betting_entries, users', unresolved: 'Target balasan harus memiliki pengirim Telegram yang dikenali.' }),
  entry('sb', betting.sb, { description: 'Tambah pemain dengan jumlah B (balas pesan)', input: '.sb N (balas pesan)', permission: 'admin', output: 'Konfirmasi taruhan', dependencies: 'betting_entries, users', unresolved: 'Sama seperti .sk.' }),
  entry('ball', betting.ball, { description: 'Terapkan semua saldo pin yang memenuhi syarat ke sisi B', input: 'ball', permission: 'admin', output: 'Jumlah pemain yang diterapkan', dependencies: 'player_balances, betting_entries', unresolved: 'Diartikan sebagai B-all; syarat: status P dan saldo pin positif.' }),
  entry('kall', betting.kall, { description: 'Terapkan semua saldo pin yang memenuhi syarat ke sisi K', input: 'kall', permission: 'admin', output: 'Jumlah pemain yang diterapkan', dependencies: 'player_balances, betting_entries', unresolved: 'Diartikan sebagai K-all.' }),
  entry('h', betting.h, { description: 'Hapus slot pemain', input: '.h NAMA', permission: 'admin', output: 'Konfirmasi penghapusan', dependencies: 'betting_entries, aliases', unresolved: 'Pencocokan nama persis pada alias/nama profil, tanpa memperhatikan huruf besar.' }),
  entry('pindah', betting.pindah, { description: 'Pindahkan pemain ke sisi sebaliknya (balas pesan)', input: '.pindah (balas pesan)', permission: 'admin', output: 'Konfirmasi pemindahan', dependencies: 'betting_entries', unresolved: 'Diblokir jika sisi tujuan ditutup; tidak ada pemindahan sebagian.' }),
  entry('tambah', betting.tambah, { description: 'Tambah jumlah taruhan pemain (balas pesan)', input: '.tambah N (balas pesan)', permission: 'admin', output: 'Konfirmasi penyesuaian', dependencies: 'betting_entries', unresolved: 'Pemain dengan entri di kedua sisi ditolak karena ambigu.' }),
  entry('kurangi', betting.kurangi, { description: 'Kurangi jumlah taruhan pemain (balas pesan)', input: '.kurangi N (balas pesan)', permission: 'admin', output: 'Konfirmasi penyesuaian', dependencies: 'betting_entries', unresolved: 'Dibatasi di nol; entri nol dianggap dihapus.' }),
  entry('c', betting.c, { description: 'Konfirmasi transfer yang tertunda', input: '.c (balas pesan opsional)', permission: 'admin', output: 'Jumlah konfirmasi', dependencies: 'pending_transfers, betting_entries', unresolved: 'Transfer dianggap dimulai via .tf yang membuat transfer tertunda antar-sisi.' }),
  entry('cr', betting.cr, { description: 'Hapus transfer yang tertunda', input: '.cr (balas pesan opsional)', permission: 'admin', output: 'Jumlah pembatalan', dependencies: 'pending_transfers', unresolved: 'Tidak ada' }),
  entry('ht', betting.ht, { description: 'Hapus semua angka desimal dari jumlah taruhan', input: '.ht', permission: 'admin', output: 'Jumlah entri yang berubah', dependencies: 'betting_entries', unresolved: 'Diartikan menghapus pecahan rupiah dari setiap entri ronde saat ini.' }),
  entry('p', betting.p, { description: 'Terapkan status P ke pengguna yang dibalas', input: '.p (balas pesan)', permission: 'admin', output: 'Konfirmasi status P', dependencies: 'player_balances', unresolved: 'Tidak ada' }),
  entry('addp', betting.addp, { description: 'Sinkronkan nilai P dari saldo yang disematkan', input: '.addp [NAMA]', permission: 'admin', output: 'Jumlah sinkronisasi atau konfirmasi penetapan P', dependencies: 'player_balances, Telegram pinned message', unresolved: 'Format daftar sematan tidak ditentukan; parser menerima format .list bot dan baris NAMA JUMLAH sederhana.' }),
  entry('tf', betting.tf, { description: 'Kirim teks "tf bang" ke pemain yang ditunjuk', input: '.tf [ID_PENGGUNA] (balas pesan opsional)', permission: 'admin', output: 'Jumlah terkirim dan jumlah transfer tertunda', dependencies: 'Telegram adapter, pending_transfers', unresolved: 'Pemain yang ditunjuk default-nya adalah yang saldo LW negatif; balasan target didukung.' }),
  entry('tflist', betting.tflist, { description: 'Tampilkan pemain yang sudah dan belum TF', input: '.tflist', permission: 'admin', output: 'Daftar SUDAH TF dan BELUM TF ronde aktif', dependencies: 'pending_transfers', unresolved: 'Hanya menghitung transfer yang dibuat lewat .tf pada ronde aktif.' }),
  entry('cc', betting.cc, { description: 'Cek akun kloning', input: '.cc (balas pesan)', permission: 'admin', output: 'Laporan perbandingan kloning', dependencies: 'own_accounts, aliases, users', unresolved: 'Deteksi kloning hanya membandingkan nama; tanpa pencarian klien Telegram di layanan.' }),

  entry('rekapwin', recap.rekapwin, { description: 'Hitung rekap kemenangan dari daftar yang dibalas', input: '/rekapwin FEE K 2-0 (balas ke daftar)', permission: 'admin', output: 'Laporan rekap serta saldo/transaksi LW yang diperbarui', dependencies: 'betting_entries/aliases, player_balances, transactions, fee_records', unresolved: 'Rumus fee diambil dari referensi rekapwin publik; pengali skor 2-0=2x, 2-1=1,5x dengan pembulatan fee ke bawah.' }),
  entry('tambah', recap.tambah, { description: 'Tambah saldo LW pemain (balas pesan)', input: '/tambah N (balas pesan)', permission: 'admin', output: 'Saldo LW baru', dependencies: 'player_balances, transactions', unresolved: 'Jumlah diartikan rupiah langsung, bukan pengali satuan.' }),
  entry('kurangi', recap.kurangi, { description: 'Kurangi saldo LW pemain (balas pesan)', input: '/kurangi N (balas pesan)', permission: 'admin', output: 'Saldo LW baru', dependencies: 'player_balances, transactions', unresolved: 'Jumlah adalah rupiah langsung.' }),
  entry('lunas', recap.lunas, { description: 'Tandai pemain sudah lunas (balas pesan)', input: '/lunas (balas pesan)', permission: 'admin', output: 'Saldo LW menjadi nol dan transaksi penyesuaian', dependencies: 'player_balances, transactions', unresolved: 'Diartikan saldo LW menjadi nol dengan transaksi penyesuaian.' }),
  entry('depo', recap.depo, { description: 'Catat setoran pemain (balas pesan)', input: '.depo N (balas pesan)', permission: 'admin', output: 'Saldo LW baru', dependencies: 'player_balances, transactions', unresolved: 'Setoran dianggap menambah saldo LW; referensi mungkin memakai saldo lain.' }),
  entry('wd', recap.wd, { description: 'Tampilkan saldo pin negatif', input: '.wd', permission: 'pengguna', output: 'Daftar saldo pin negatif pemain atau pemberitahuan kosong', dependencies: 'player_balances', unresolved: 'Tidak ada' }),
  entry('defrkpw', recap.defrkpw, { description: 'Atur persentase rekap default', input: '.defrkpw 5.5', permission: 'admin', output: 'Konfirmasi persentase default', dependencies: 'group_settings', unresolved: 'Tidak ada' }),
  entry('rkpw', recap.rkpw, { description: 'Buat rekap cepat dari ronde aktif', input: '/rkpw FEE K 2-0 (atau /rkpw bila roll terkonfirmasi)', permission: 'admin', output: 'Hasil rekap LW (di-pin) atau penjelasan', dependencies: 'betting_entries, recap_states', unresolved: '' }),
  entry('setbrowser', recap.setbrowser, { description: 'Simpan browser untuk rekap LW', input: '/setbrowser NAMA', permission: 'admin', output: 'Konfirmasi browser disimpan', dependencies: 'recap_states', unresolved: 'Tidak ada' }),
  entry('setdevice', recap.setdevice, { description: 'Simpan device untuk rekap LW', input: '/setdevice NAMA', permission: 'admin', output: 'Konfirmasi device disimpan', dependencies: 'recap_states', unresolved: 'Tidak ada' }),
  entry('resetlw', recap.resetlw, { description: 'Reset semua saldo, utang, dan riwayat game LW', input: '/resetlw', permission: 'owner', output: 'Konfirmasi reset', dependencies: 'recap_states, player_balances', unresolved: 'Menghapus semua riwayat GAME, saldo/hutang LW, dan menolkan lw_balance grup; tidak menghapus taruhan ronde aktif.' }),
  entry('fee', recap.fee, { description: 'Hitung fee untuk sisi tertentu', input: '.fee K|B', permission: 'admin', output: 'Bruto, fee, bersih', dependencies: 'betting_entries, fee_records', unresolved: 'Memakai persentase fee default dan menyimpan fee_records.' }),
  entry('hasilfee', recap.hasilfee, { description: 'Tampilkan akumulasi fee', input: '.hasilfee', permission: 'pengguna', output: 'Total fee dan catatan untuk ronde aktif (atau semua)', dependencies: 'fee_records', unresolved: 'Tidak ada' }),
  entry('resetfee', recap.resetfee, { description: 'Reset catatan fee', input: '.resetfee', permission: 'admin', output: 'Jumlah yang dihapus', dependencies: 'fee_records', unresolved: 'Dibatasi pada ronde aktif jika ada.' }),

  entry('sv', alias.sv, { description: 'Simpan alias pengguna yang dibalas', input: '.sv NAMA (balas pesan)', permission: 'admin', output: 'Konfirmasi alias tersimpan', dependencies: 'aliases, contacts', unresolved: 'Keunikan alias per grup ditegakkan tanpa memperhatikan huruf besar.' }),
  entry('svall', alias.svall, { description: 'Simpan semua pemain yang ada di daftar', input: '.svall', permission: 'admin', output: 'Jumlah tersimpan', dependencies: 'aliases, betting_entries', unresolved: 'Memakai alias yang sudah ada atau nama depan Telegram.' }),
  entry('unsvall', alias.unsvall, { description: 'Hapus semua alias tersimpan', input: '.unsvall', permission: 'admin', output: 'Jumlah yang dihapus', dependencies: 'aliases', unresolved: 'Tidak ada' }),
  entry('unsv', alias.unsv, { description: 'Hapus satu alias tersimpan', input: '.unsv NAMA', permission: 'admin', output: 'Hasil penghapusan', dependencies: 'aliases', unresolved: 'Menerima nama alias, ID pengguna numerik, atau konteks balasan.' }),
  entry('svlist', alias.svlist, { description: 'Tampilkan alias tersimpan', input: '.svlist', permission: 'pengguna', output: 'Daftar alias beserta ID pengguna dan penanda OWN', dependencies: 'aliases, own_accounts', unresolved: 'Tidak ada' }),
  entry('svdel', alias.svdel, { description: 'Hapus sebuah alias', input: '.svdel NAMA', permission: 'admin', output: 'Hasil penghapusan', dependencies: 'aliases', unresolved: 'Alias dari .delsv.' }),
  entry('delsv', alias.delsv, { description: 'Hapus sebuah alias', input: '.delsv NAMA', permission: 'admin', output: 'Hasil penghapusan', dependencies: 'aliases', unresolved: 'Alias dari .svdel.' }),
  entry('delallsv', alias.delallsv, { description: 'Hapus semua alias kecuali OWN', input: '.delallsv', permission: 'admin', output: 'Jumlah yang dihapus', dependencies: 'aliases, own_accounts', unresolved: 'Alias OWN ditentukan dari tabel own_accounts.' }),
  entry('svsync', alias.svsync, { description: 'Normalkan/sinkronkan nama', input: '.svsync', permission: 'admin', output: 'Jumlah normalisasi dan sinkronisasi kontak', dependencies: 'aliases, Telegram adapter', unresolved: 'Sinkronisasi kontak Telegram butuh dukungan adapter; kegagalan dicatat, tidak fatal.' }),
  entry('kontaklist', alias.kontaklist, { description: 'Tampilkan informasi kontak', input: '.kontaklist [NAMA]', permission: 'pengguna', output: 'Daftar kontak atau kontak terfilter', dependencies: 'contacts, aliases', unresolved: 'Kontak adalah catatan DB lokal yang disimpan alur alias.' }),
  entry('svown', alias.svown, { description: 'Simpan akun OWN', input: '.svown (balas pesan)', permission: 'admin', output: 'Konfirmasi OWN', dependencies: 'own_accounts', unresolved: 'Membutuhkan target balasan.' }),
  entry('unsvown', alias.unsvown, { description: 'Hapus status OWN', input: '.unsvown [ID_PENGGUNA]', permission: 'admin', output: 'Konfirmasi penghapusan', dependencies: 'own_accounts', unresolved: 'Menerima ID numerik atau target balasan.' }),
  entry('svdelown', alias.svdelown, { description: 'Hapus entri OWN tertentu', input: '.svdelown [ID_PENGGUNA]', permission: 'admin', output: 'Konfirmasi penghapusan', dependencies: 'own_accounts', unresolved: 'Handler sama dengan .unsvown.' }),
  entry('svdelownall', alias.svdelownall, { description: 'Hapus semua entri OWN', input: '.svdelownall', permission: 'admin', output: 'Jumlah yang dihapus', dependencies: 'own_accounts', unresolved: 'Tidak ada' }),
  entry('tagu', alias.tagu, { description: 'Tag akun OWN yang tertaut', input: '.tagu', permission: 'pengguna', output: 'Sebutan HTML akun OWN', dependencies: 'own_accounts', unresolved: 'Hanya menandai akun OWN; keanggotaan grup tidak diverifikasi.' }),
  entry('tags', alias.tags, { description: 'Tag pemain dalam daftar saat ini', input: '.tags', permission: 'pengguna', output: 'Sebutan HTML pemain ronde saat ini', dependencies: 'betting_entries, aliases', unresolved: 'Tidak ada' }),

  entry('addakses', access.addakses, { description: 'Izinkan sebuah grup', input: '.addakses [ID_CHAT]', permission: 'pemilik', output: 'Konfirmasi izin', dependencies: 'groups', unresolved: 'Khusus pemilik; tanpa argumen mengizinkan chat saat ini.' }),
  entry('delakses', access.delakses, { description: 'Hapus izin grup', input: '.delakses [ID_CHAT]', permission: 'pemilik', output: 'Konfirmasi penghapusan', dependencies: 'groups', unresolved: 'Khusus pemilik.' }),
  entry('akses', access.akses, { description: 'Berikan akses pengguna', input: '.akses [ID_PENGGUNA|balas] [admin|pengguna]', permission: 'admin', output: 'Konfirmasi pemberian akses', dependencies: 'permissions', unresolved: 'Peran default adalah pengguna.' }),
  entry('unakses', access.unakses, { description: 'Cabut akses pengguna', input: '.unakses ID_PENGGUNA|balas', permission: 'admin', output: 'Konfirmasi pencabutan', dependencies: 'permissions', unresolved: 'Tidak ada' }),
  entry('lockuser', access.lockuser, { description: 'Kunci pengguna', input: '.lockuser ID_PENGGUNA|balas', permission: 'admin', output: 'Konfirmasi kunci/buka kunci', dependencies: 'locked_users', unresolved: 'Mengubah kunci jika pengguna sudah terkunci.' }),
  entry('lockuserlist', access.lockuserlist, { description: 'Tampilkan pengguna terkunci', input: '.lockuserlist', permission: 'admin', output: 'Daftar pengguna terkunci', dependencies: 'locked_users', unresolved: 'Tidak ada' }),
  entry('onlock', access.onlock, { description: 'Aktifkan penguncian pemain', input: '.onlock', permission: 'admin', output: 'Konfirmasi', dependencies: 'group_settings', unresolved: 'Tidak ada' }),
  entry('offlock', access.offlock, { description: 'Nonaktifkan penguncian pemain', input: '.offlock', permission: 'admin', output: 'Konfirmasi', dependencies: 'group_settings', unresolved: 'Tidak ada' }),

  entry('k', roll.k, { description: 'Konfirmasi permintaan roll (balas pesan)', input: '.k (balas ke permintaan roll)', permission: 'admin', output: 'Angka dan sisi yang dikonfirmasi', dependencies: 'roll_requests, roll_settings', unresolved: 'Sumber permintaan roll dianggap pesan dadu atau angka 1-6.' }),
  entry('sets', roll.sets, { description: 'Atur stiker M1/M2/M3', input: '.sets m1|m2|m3 (balas ke stiker)', permission: 'admin', output: 'Konfirmasi stiker teratur', dependencies: 'roll_settings', unresolved: 'Penyimpanan stiker memakai referensi dokumen yang diunduh.' }),
  entry('rsets', roll.rsets, { description: 'Reset pengaturan stiker', input: '.rsets', permission: 'admin', output: 'Konfirmasi reset', dependencies: 'roll_settings', unresolved: 'Tidak ada' }),
  entry('m1', roll.m1, { description: 'Mulai M1', input: '.m1', permission: 'admin', output: 'M1 dimulai dan mengirim stiker yang diatur', dependencies: 'roll_settings, Telegram adapter', unresolved: 'Konflik M2/M3; alur M-round referensi belum sepenuhnya ditentukan.' }),
  entry('angkaulang', roll.angkaulang, { description: 'Ulangi angka sebelumnya', input: '.angkaulang', permission: 'admin', output: 'Angka sebelumnya dan pengiriman ulang stiker jika tersedia', dependencies: 'roll_settings', unresolved: 'Perilaku pengulangan referensi mungkin berbeda; saat ini mengulang angka terakhir.' }),

  entry('bc', broadcast.bc, { description: 'Broadcast pesan ke chat yang memenuhi syarat', input: '.bc PESAN (balas pesan opsional)', permission: 'pemilik', output: 'Ringkasan antrean pekerjaan broadcast', dependencies: 'broadcast_jobs, broadcast_targets', unresolved: 'Target default semua grup berizin yang tidak diblokir, kecuali grup saat ini.' }),
  entry('addbl', broadcast.addbl, { description: 'Tambah chat/pengguna ke daftar blokir broadcast', input: '.addbl [ID_CHAT]', permission: 'pemilik', output: 'Konfirmasi daftar blokir', dependencies: 'broadcast_blacklist', unresolved: 'Memakai ID chat sebagai target broadcast.' }),
  entry('delbl', broadcast.delbl, { description: 'Hapus entri dari daftar blokir broadcast', input: '.delbl [ID_CHAT]', permission: 'pemilik', output: 'Konfirmasi penghapusan', dependencies: 'broadcast_blacklist', unresolved: 'Tidak ada' })
];

const BY_NAME = new Map();
for (const item of COMMANDS) {
  if (!BY_NAME.has(item.name)) BY_NAME.set(item.name, item);
}
const ALIASES = { undors: 'undo', delsv: 'svdel', svdelown: 'svdelown' };
for (const item of COMMANDS) {
  if (ALIASES[item.name]) BY_NAME.set(item.name, BY_NAME.get(ALIASES[item.name]) || item);
}

module.exports = { COMMANDS, BY_NAME };
