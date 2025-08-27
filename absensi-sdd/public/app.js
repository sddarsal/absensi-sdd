document.getElementById('tanggal').valueAsDate = new Date();
const info = document.getElementById('info');
const tableWrap = document.getElementById('tableWrap');
const tblBody = document.getElementById('tblBody');
const summary = document.getElementById('summary');

document.getElementById('btnReset').addEventListener('click', ()=>{
  tblBody.innerHTML=''; tableWrap.classList.add('hidden'); info.textContent=''; summary.textContent='0 siswa';
});

document.getElementById('btnLoad').addEventListener('click', async ()=>{
  const unit = document.getElementById('unit').value;
  const kelas = document.getElementById('kelas').value;
  const bagian = document.getElementById('bagian').value;
  const tanggal = document.getElementById('tanggal').value;
  if (!tanggal) { info.textContent='Pilih tanggal dulu'; return; }
  info.textContent = 'Memuat... (backend akan login otomatis jika perlu)';
  tableWrap.classList.add('hidden');
  try {
    const res = await fetch(`/api/students?unit=${unit}&kelas=${kelas}&bagian=${bagian}&tanggal=${tanggal}`);
    const j = await res.json();
    if (!j.ok) { info.textContent = 'Gagal: ' + (j.error||''); return; }
    tblBody.innerHTML='';
    j.students.forEach((s,i)=>{
      const tr = document.createElement('tr');
      tr.className='hover:bg-gray-50';
      tr.innerHTML = `
        <td class="px-3 py-2">${i+1}</td>
        <td class="px-3 py-2">${s.no_induk||''}</td>
        <td class="px-3 py-2">${s.nama||''}</td>
        <td class="px-3 py-2">${s.kamar||''}</td>
        <td class="px-3 py-2">
          <label class="mr-2"><input type="radio" name="st-${i}" value="H" checked> H</label>
          <label class="mr-2"><input type="radio" name="st-${i}" value="S"> S</label>
          <label class="mr-2"><input type="radio" name="st-${i}" value="I"> I</label>
          <label class="mr-2"><input type="radio" name="st-${i}" value="A"> A</label>
          <label class="mr-2"><input type="radio" name="st-${i}" value="T"> T</label>
        </td>`;
      tr.dataset.index = i;
      tr.dataset.no_induk = s.no_induk || '';
      tr.dataset.nama = s.nama || '';
      tblBody.appendChild(tr);
    });
    summary.textContent = `${j.students.length} siswa`;
    tableWrap.classList.remove('hidden');
    info.textContent = 'Daftar siswa terambil.';
  } catch(e){ info.textContent = 'Gagal: '+e.message; }
});

document.getElementById('markH').addEventListener('click', ()=>{
  document.querySelectorAll('input[type="radio"][value="H"]').forEach(r=>r.checked=true);
});

document.getElementById('save').addEventListener('click', async ()=>{
  const unit = document.getElementById('unit').value;
  const kelas = document.getElementById('kelas').value;
  const bagian = document.getElementById('bagian').value;
  const tanggal = document.getElementById('tanggal').value;
  const rows = Array.from(document.querySelectorAll('#tblBody tr'));
  const students = rows.map((tr, i)=>{
    const status = document.querySelector(`input[name="st-${i}"]:checked`).value;
    return { no_induk: tr.dataset.no_induk, nama: tr.dataset.nama, status };
  });
  info.textContent = 'Menyimpan...';
  try {
    const res = await fetch('/api/submit', {
      method:'POST', headers:{'Content-Type':'application/json'},
      body: JSON.stringify({ unit, kelas, bagian, tanggal, students })
    });
    const j = await res.json();
    if (j.ok) info.textContent = '✅ ' + j.summary;
    else info.textContent = '❌ ' + (j.error||'');
  } catch(e){ info.textContent = 'Gagal: '+e.message; }
});
