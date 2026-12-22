const SUPABASE_URL = "https://dbakpnpzslvvdgxychcg.supabase.co";
        const SUPABASE_KEY = "sb_publishable_V1BJXeUpyEaRqcWAIp9Kbg_vP2f1iDH";
        const client = window.supabase.createClient(SUPABASE_URL, SUPABASE_KEY);
        
        let currentProjectId = null;
        let searchTimeout = null;
        let existingAttachments = []; 
        let dashboardChartInstance = null; 
        let documentsData = [];
        let notesData = [];
        let projectCache = [];
        let archivedTasksCache = [];
        let draftSubtasks = [];
        let subtaskContext = null;
        let doneResolve = null;
        let tasksCache = []; // Untuk Kanban dan caching lokal agar drag drop smooth

        // Work year is independent of due date. A fresh session starts in the current WIB year.
        const currentWorkYear = () => Number(new Intl.DateTimeFormat('en',{timeZone:'Asia/Jakarta',year:'numeric'}).format(new Date()));
        const validWorkYear = value => Number.isInteger(Number(value)) && Number(value)>=1900 && Number(value)<=9999;
        let selectedWorkYear = currentWorkYear();
        let allTasks=[], allArchivedTasks=[], allDocuments=[], allNotes=[];
        function recordWorkYear(row, kind='task') {
            if(validWorkYear(row.work_year)) return Number(row.work_year);
            // Legacy fallback (same rule as the SQL migration).
            if(kind==='task' && /^\d{4}-/.test(row.deadline||'') && validWorkYear(String(row.deadline).slice(0,4))) return Number(String(row.deadline).slice(0,4));
            if(row.created_at) {
                const date=new Date(row.created_at);
                if(!Number.isNaN(date.getTime())) return Number(new Intl.DateTimeFormat('en',{timeZone:'Asia/Jakarta',year:'numeric'}).format(date));
            }
            return 2026; // legacy rows with no usable date predate introduction of work_year
        }
        const forWorkYear = (rows,kind='task',year=selectedWorkYear) => rows.filter(row=>recordWorkYear(row,kind)===year);
        function applyWorkYear() {
            tasksCache=forWorkYear(allTasks);
            archivedTasksCache=forWorkYear(allArchivedTasks);
            documentsData=forWorkYear(allDocuments,'document');
            notesData=forWorkYear(allNotes,'note');
        }
        function projectsForYear() {
            const ids=new Set([...tasksCache,...archivedTasksCache,...documentsData,...notesData].map(row=>String(row.project_id)));
            return projectCache.filter(p=>ids.has(String(p.id)));
        }
        function updateYearSelector() {
            const current=currentWorkYear(), years=new Set([selectedWorkYear,current]);
            for(let i=-5;i<=5;i++) years.add(current+i);
            for(const row of [...allTasks,...allArchivedTasks])years.add(recordWorkYear(row));
            for(const row of [...allDocuments,...allNotes])years.add(recordWorkYear(row,'resource'));
            const select=document.getElementById('workYearFilter'); if(!select)return;
            select.innerHTML=[...years].filter(validWorkYear).sort((a,b)=>b-a).map(year=>`<option value="${year}">${year}${year===current?' (sekarang)':''}</option>`).join('');
            select.value=String(selectedWorkYear);
        }
        async function changeWorkYear(value) {
            if(!validWorkYear(value))return;
            selectedWorkYear=Number(value);
            applyWorkYear();
            updateYearSelector();
            await renderYearViews();
        }
        async function renderYearViews() {
            await loadStats();
            await renderTable();
            renderDocuments(); renderNotes(); renderNotifications();
            if(document.getElementById('projectPage').style.display==='block') await renderProjects();
            if(document.getElementById('kanbanPage').style.display==='block') await renderKanban();
            if(document.getElementById('archivePage').style.display==='block') await renderArchive();
            if(document.getElementById('reportsPage').style.display==='block') await loadReportSummary();
            if(currentProjectId && document.getElementById('projectDetailPage').style.display==='block') await openProject(currentProjectId);
        }
        // Avoid the PostgREST default result limit when several work years accumulate.
        async function readAllRows(table, archived) {
            const result=[];
            for(let offset=0;;offset+=500){
                let query=client.from(table).select('*').order('id',{ascending:true}).range(offset,offset+499);
                if(archived!==undefined) query=query.eq('archived',archived);
                const {data,error}=await query;
                if(error)throw error;
                result.push(...(data||[]));
                if(!data || data.length<500)return result;
            }
        }

        function initTheme() {
            const theme = localStorage.getItem('taskflow-theme');
            document.documentElement.classList.toggle('dark', theme === 'dark' || (!theme && window.matchMedia('(prefers-color-scheme: dark)').matches));
        }
        function toggleTheme() {
            document.documentElement.classList.toggle('dark');
            localStorage.setItem('taskflow-theme', document.documentElement.classList.contains('dark') ? 'dark' : 'light');
            if (dashboardChartInstance) loadStats();
        }

        function updateRealtimeClock() {
            const now = new Date();
            const date = new Intl.DateTimeFormat('id-ID', { weekday:'short', day:'numeric', month:'short', timeZone:'Asia/Jakarta' }).format(now);
            const time = new Intl.DateTimeFormat('id-ID', { hour:'2-digit', minute:'2-digit', second:'2-digit', hourCycle:'h23', timeZone:'Asia/Jakarta' }).format(now);
            document.getElementById('currentDate').textContent = date;
            document.getElementById('currentTime').textContent = time;
            const boardDate=document.getElementById('kanbanBoardDate');
            if(boardDate) boardDate.textContent=new Intl.DateTimeFormat('id-ID',{weekday:'long',day:'numeric',month:'long',timeZone:'Asia/Jakarta'}).format(now).toUpperCase();
        }

        document.addEventListener("DOMContentLoaded", async () => {
            initTheme(); updateYearSelector();
            lucide.createIcons();
            updateRealtimeClock();
            setInterval(updateRealtimeClock, 1000);
            await refreshAll();
        });

        async function refreshAll() {
            try {
                const rows=await readAllRows('tasks');
                allTasks=rows.filter(t=>!t.archived);allArchivedTasks=rows.filter(t=>!!t.archived);
                await loadProjectDropdown();
                await loadResources(false);
                applyWorkYear();updateYearSelector();
                await renderYearViews();
            } catch(e){showToast('Gagal membaca atau memperbarui data: '+e.message,'danger');}
        }

        async function loadStats() {
            const projects=projectsForYear(), tasks=tasksCache, archiveTasks=archivedTasksCache;
            if (projects && tasks && archiveTasks) {
                // Update Arsip Stats
                document.getElementById("archiveTotalTask").innerText = archiveTasks.length;
                const uniqueProject = new Set(archiveTasks.map(task => task.project_id));
                document.getElementById("archiveProjectCount").innerText = uniqueProject.size;

                const today = new Date().toISOString().split("T")[0];
                
                // Kalkulasi Stats Utama
                const countPending = tasks.filter(t => t.status !== "done").length;
                const countDone = [...tasks, ...archiveTasks].filter(t => t.status === "done").length;
                const countTodo = tasks.filter(t => t.status === "todo").length;
                const countProgress = tasks.filter(t => t.status === "progress").length;
                
                const overdueTasks = tasks.filter(t => t.status !== "done" && t.deadline < today)
                                         .sort((a,b) => new Date(a.deadline) - new Date(b.deadline));
                const countOverdue = overdueTasks.length;
                const dateInThreeDays = new Date(); dateInThreeDays.setDate(dateInThreeDays.getDate() + 3);
                const threeDays = dateInThreeDays.toISOString().split('T')[0];
                const dateTomorrow = new Date(); dateTomorrow.setDate(dateTomorrow.getDate() + 1);
                const tomorrow = dateTomorrow.toISOString().split('T')[0];
                const todayTasks = tasks.filter(t => t.status !== 'done' && t.deadline === today);
                const nearTasks = tasks.filter(t => t.status !== 'done' && t.deadline > tomorrow && t.deadline <= threeDays)
                    .sort((a,b) => new Date(a.deadline) - new Date(b.deadline));

                document.getElementById("statTotalProject").innerText = projects.length;
                document.getElementById("statTotalTask").innerText = countPending + countDone;
                document.getElementById("statPending").innerText = countPending;
                document.getElementById("statDone").innerText = countDone;

                updateDashboardChart(countTodo, countProgress, countDone);

                document.getElementById("statOverdueBadge").innerText = `${countOverdue} Task`;
                const overdueContainer = document.getElementById("dashboardOverdueList");
                
                if(countOverdue === 0) {
                    overdueContainer.innerHTML = `<div class="flex flex-col items-center justify-center h-full text-slate-500 py-10"><i data-lucide="smile" class="w-10 h-10 mb-3 text-slate-300"></i><p>Hebat! Tidak ada task yang terlambat.</p></div>`;
                } else {
                    let htmlList = '';
                    const maxDisplay = Math.min(5, overdueTasks.length);
                    for(let i=0; i < maxDisplay; i++) {
                        let t = overdueTasks[i];
                        let projName = projects.find(p => p.id == t.project_id)?.name || "Unknown Project";
                        const diffTime = Math.abs(new Date(today) - new Date(t.deadline));
                        const diffDays = Math.ceil(diffTime / (1000 * 60 * 60 * 24));
                        htmlList += `
                        <div onclick="openProject(${t.project_id})" class="cursor-pointer flex flex-col sm:flex-row sm:items-center justify-between p-4 border-b border-slate-100 last:border-0 hover:bg-slate-50 transition-colors">
                            <div><h4 class="font-bold text-slate-900 text-sm">${t.title}</h4><p class="text-xs text-slate-500 mt-1"><i data-lucide="folder" class="w-3 h-3 inline"></i> ${projName}</p></div>
                            <div class="mt-2 sm:mt-0 text-right"><span class="block text-xs font-semibold text-red-600 bg-red-50 px-2 py-1 rounded">Telat ${diffDays} Hari</span><span class="block text-[11px] text-slate-400 mt-1">Selesai: ${t.deadline}</span></div>
                        </div>`;
                    }
                    if(overdueTasks.length > 5) htmlList += `<div class="text-center p-3 text-xs text-brand-600 font-medium cursor-pointer hover:underline" onclick="showAllTasks(event)">Lihat ${overdueTasks.length - 5} task lainnya di Semua Task &rarr;</div>`;
                    overdueContainer.innerHTML = htmlList;
                }
                
                document.getElementById('statNearDeadlineBadge').innerText = `${nearTasks.length} Task`;
                document.getElementById('statTodayDeadlineBadge').innerText = `${todayTasks.length} Task`;
                document.getElementById('dashboardTodayDeadlineList').innerHTML = todayTasks.length ? todayTasks.map(t => `<div onclick="openProject(${t.project_id})" class="cursor-pointer flex items-center justify-between p-4 border-b border-slate-100 hover:bg-red-50 transition-colors"><div><h4 class="font-bold text-slate-900 text-sm">${esc(t.title)}</h4><p class="text-xs text-slate-500 mt-1"><i data-lucide="folder" class="w-3 h-3 inline"></i> ${esc(projects.find(p=>p.id==t.project_id)?.name||'Unknown')}</p></div><span class="text-xs font-semibold text-red-700 bg-red-100 px-2 py-1 rounded">Hari ini</span></div>`).join('') : '<div class="text-center p-6 text-sm text-slate-500">Tidak ada deadline hari ini.</div>';
                document.getElementById('dashboardNearDeadlineList').innerHTML = nearTasks.length ? nearTasks.map(t => `<div onclick="openProject(${t.project_id})" class="cursor-pointer flex flex-col sm:flex-row sm:items-center justify-between p-4 border-b border-slate-100 hover:bg-amber-50 transition-colors"><div><h4 class="font-bold text-slate-900 text-sm">${esc(t.title)}</h4><p class="text-xs text-slate-500 mt-1"><i data-lucide="folder" class="w-3 h-3 inline"></i> ${esc(projects.find(p=>p.id==t.project_id)?.name||'Unknown')}</p></div><span class="mt-2 sm:mt-0 text-xs font-semibold text-amber-700 bg-amber-100 px-2 py-1 rounded">${t.deadline}</span></div>`).join('') : '<div class="text-center p-6 text-sm text-slate-500">Tidak ada deadline dalam 3 hari ke depan.</div>';
                lucide.createIcons();
            }
        }

        function updateDashboardChart(todo, progress, done) {
            const ctx = document.getElementById('taskStatusChart');
            const total = todo + progress + done;
            const percentDone = total === 0 ? 0 : Math.round((done / total) * 100);

            const textDiv = document.getElementById("chartCenterText");
            const percentageSpan = document.getElementById("chartCenterPercentage");
            if(total > 0) { textDiv.classList.remove("hidden"); percentageSpan.innerText = `${percentDone}%`; } else { textDiv.classList.add("hidden"); }

            if(dashboardChartInstance) dashboardChartInstance.destroy(); 
            dashboardChartInstance = new Chart(ctx, {
                type: 'doughnut',
                data: {
                    labels: ['Todo', 'Progress', 'Done'],
                    datasets: [{
                        data: total === 0 ? [1] : [todo, progress, done],
                        backgroundColor: total === 0 ? ['#f1f5f9'] : ['#fef3c7', '#dbeafe', '#22c55e'],
                        borderWidth: 0, hoverOffset: 4
                    }]
                },
                options: {
                    responsive: true, maintainAspectRatio: false, cutout: '75%',
                    plugins: { legend: { position: 'bottom', labels: { usePointStyle: true, padding: 20, font: { family: "'Inter', sans-serif", size: 12 } } }, tooltip: { callbacks: { label: function(context) { if(total === 0) return ' Belum ada data'; let label = context.label || ''; if (label) label += ': '; if (context.parsed !== null) label += context.parsed + ' Task'; return label; } } } }
                }
            });
        }

        async function loadProjectDropdown() {
            const { data } = await client.from("projects").select("*").eq("archived", false).order("id");
            if (!data) return;
            let filterHtml = `<option value="">Semua Project</option>`, formHtml = "";
            data.forEach(p => { filterHtml += `<option value="${p.id}">${p.name}</option>`; formHtml += `<option value="${p.id}">${p.name}</option>`; });
            const keepFilter=(id,html)=>{const el=document.getElementById(id),value=el.value;el.innerHTML=html;if([...el.options].some(o=>o.value===value))el.value=value;};
            keepFilter('filterProject',filterHtml);
            keepFilter('kanbanFilterProject',filterHtml);
            document.getElementById("taskProject").innerHTML = formHtml;
            projectCache = data;
            const resourceOptions = `<option value="">Pilih project</option>` + formHtml;
            document.getElementById("documentProject").innerHTML = resourceOptions;
            document.getElementById("noteProject").innerHTML = resourceOptions;
            const filterOptions = `<option value="">Semua Project</option>` + formHtml;
            keepFilter('documentProjectFilter',filterOptions);
            keepFilter('noteProjectFilter',filterOptions);
        }

        // === LOGIKA KANBAN & DRAG DROP ===
        async function renderKanban() {
            const filterProj = document.getElementById("kanbanFilterProject").value;
            // Archived Done tasks are visible on Kanban, but remain in the archive.
            const uniqueTasks = new Map(tasksCache.filter(t => !t.archived).map(t => [String(t.id), t]));
            archivedTasksCache.filter(t => t.status === 'done').forEach(t => uniqueTasks.set(String(t.id), {...t, archived:true}));
            let tasks = [...uniqueTasks.values()];

            if(filterProj) tasks = tasks.filter(t => String(t.project_id) === filterProj);
            
            const cols = { todo: document.getElementById("kanbanColTodo"), progress: document.getElementById("kanbanColProgress"), done: document.getElementById("kanbanColDone") };
            let counts = { todo: 0, progress: 0, done: 0 };
            const today = new Date().toISOString().split('T')[0];
            
            // Bersihkan kolom
            Object.values(cols).forEach(col => col.innerHTML = '');

            tasks.forEach(t => {
                if(!cols[t.status]) return; // Skip if invalid status
                counts[t.status]++;
                
                let proj = projectCache.find(p => p.id == t.project_id) || { name: 'Unknown', color: '#ccc' };
                let deadlineClass = "text-slate-500 bg-slate-100";
                let deadlineIcon = "calendar";
                
                if (t.status !== 'done') {
                    if (t.deadline < today) { deadlineClass = "text-red-600 bg-red-100"; deadlineIcon = "alert-triangle"; }
                    else if (t.deadline === today) { deadlineClass = "text-amber-600 bg-amber-100"; deadlineIcon = "clock"; }
                }

                // Checklists status
                let checklistText = subtaskButton(t, true);

                const isArchived = !!t.archived;
                const mobileStatusOptions = [['todo','Todo'],['progress','In Progress'],['done','Done']].map(([value,label]) => `<option value="${value}" ${t.status===value?'selected':''}>${label}</option>`).join('');
                const cardActions = isArchived ? 'draggable="false"' : `draggable="true" ondragstart="kanbanDragStart(event, ${t.id})" ondragend="kanbanDragEnd(event)" onclick="editKanbanTask(${t.id})"`;

                const cardHtml = `
                <div class="kanban-card bg-white p-4 rounded-xl shadow-sm border border-slate-200 hover:border-brand-300 hover:shadow-md transition-all dark:bg-slate-800 dark:border-slate-600" 
                     ${cardActions}>
                    
                    <div class="flex justify-between items-start mb-2">
                        <span class="text-[10px] font-bold uppercase px-2 py-0.5 rounded tracking-wide" style="color: ${proj.color}; background-color: ${proj.color}20">${esc(proj.name)}</span>
                        <div class="flex gap-2">
                            ${checklistText}
                            ${isArchived ? '' : `<button type="button" class="action-btn text-red-600" title="Arsipkan atau hapus task" onclick="event.stopPropagation(); confirmDelete(${t.id}, 'task')"><i data-lucide="trash-2" class="w-4 h-4"></i></button>`}
                        </div>
                    </div>
                    
                    <h4 class="font-bold text-slate-800 text-sm mb-1 leading-snug dark:text-slate-100">${esc(t.title)}</h4>
                    ${t.description ? `<p class="text-xs text-slate-500 line-clamp-2 mb-3 leading-relaxed dark:text-slate-400">${esc(t.description)}</p>` : '<div class="mb-3"></div>'}
                    
                    <div class="mt-auto flex justify-between items-center border-t border-slate-100 pt-3 dark:border-slate-700">
                        ${isArchived ? '<span class="kanban-archive-badge" title="Task selesai tersimpan di Arsip Task"><i data-lucide="archive" class="w-3 h-3"></i> Diarsipkan</span>' : `<select class="kanban-mobile-status" aria-label="Ubah status task" onclick="event.stopPropagation()" onchange="moveKanbanTask(this, ${t.id})">${mobileStatusOptions}</select>`}
                        <span class="flex items-center gap-1 text-[11px] font-semibold px-2 py-1 rounded ${deadlineClass}"><i data-lucide="${deadlineIcon}" class="w-3 h-3"></i> ${t.deadline}</span>
                        
                        <div class="flex -space-x-2">
                            <!-- Placeholder User Avatar (Kanban look) -->
                            <img class="w-6 h-6 rounded-full border-2 border-white dark:border-slate-800" src="https://ui-avatars.com/api/?name=F+E&background=random&color=fff" alt="User">
                        </div>
                    </div>
                </div>`;
                
                cols[t.status].insertAdjacentHTML('beforeend', cardHtml);
            });

            document.getElementById("kanbanCountTodo").innerText = counts.todo;
            document.getElementById("kanbanCountProgress").innerText = counts.progress;
            document.getElementById("kanbanCountDone").innerText = counts.done;
            lucide.createIcons();
        }

        function editKanbanTask(id) {
            const task = tasksCache.find(t => String(t.id) === String(id) && !t.archived);
            if (task) editTask(task);
        }

        // Drag & Drop Events
        function kanbanDragStart(ev, taskId) {
            if (!tasksCache.some(t => String(t.id) === String(taskId) && !t.archived)) { ev.preventDefault(); return; }
            ev.dataTransfer.setData("taskId", taskId);
            setTimeout(() => { ev.target.classList.add('dragging'); }, 0);
        }
        function kanbanDragEnd(ev) {
            ev.target.classList.remove('dragging');
            document.querySelectorAll('.kanban-dropzone').forEach(el => el.classList.remove('drag-over'));
        }
        function kanbanAllowDrop(ev) {
            ev.preventDefault();
        }
        function kanbanDragEnter(ev) {
            ev.preventDefault();
            const dropzone = ev.target.closest('.kanban-dropzone');
            if(dropzone) dropzone.classList.add('drag-over');
        }
        function kanbanDragLeave(ev) {
            const dropzone = ev.target.closest('.kanban-dropzone');
            if(dropzone) dropzone.classList.remove('drag-over');
        }
        async function kanbanDrop(ev, newStatus) {
            ev.preventDefault();
            document.querySelectorAll('.kanban-dropzone').forEach(el => el.classList.remove('drag-over'));
            const taskId = ev.dataTransfer.getData("taskId");
            if (taskId) await toggleStatus(taskId, newStatus);
        }

        async function moveKanbanTask(select, taskId) {
            const next = select.value;
            await toggleStatus(taskId, next);
            renderKanban();
        }

        const esc = (value = '') => String(value).replace(/[&<>'"]/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;',"'":'&#39;','"':'&quot;'}[c]));
        const localRows = (name) => JSON.parse(localStorage.getItem(`taskflow-${name}`) || '[]');
        const saveLocalRows = (name, rows) => localStorage.setItem(`taskflow-${name}`, JSON.stringify(rows));
        
        async function loadResources(render=true) {
            const [docs,notes]=await Promise.allSettled([readAllRows('documents'),readAllRows('notes')]);
            const mergeLocal=(result,table)=>{
                const remote=result.status==='fulfilled'?result.value:[];
                const local=localRows(table).filter(row=>!remote.some(r=>String(r.id)===String(row.id))).map(row=>({...row,_local:true}));
                if(result.status==='rejected')showToast('Gagal membaca '+table+' dari Supabase; menampilkan data lokal yang tersedia.','warning');
                return [...remote,...local].sort((a,b)=>String(b.created_at||'').localeCompare(String(a.created_at||'')));
            };
            allDocuments=mergeLocal(docs,'documents');allNotes=mergeLocal(notes,'notes');
            applyWorkYear();updateYearSelector();
            if(render){renderDocuments();renderNotes();renderNotifications();}
        }
        function projectName(id) { return projectCache.find(p => String(p.id) === String(id))?.name || 'Tanpa project'; }
        function projectColor(id) { return projectCache.find(p => String(p.id) === String(id))?.color || '#f59e0b'; }
        
        function renderDocuments() { /*... existing render logic ...*/ 
            const target = document.getElementById('documentsList'); if (!target) return;
            const filter=document.getElementById('documentProjectFilter')?.value || '', query=(document.getElementById('documentSearch')?.value || '').toLowerCase(); const rows=documentsData.filter(d=>(!filter || String(d.project_id)===filter) && `${d.name} ${d.description||''} ${projectName(d.project_id)}`.toLowerCase().includes(query));
            target.innerHTML = rows.length ? rows.map(d => `<div class="p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-3"><div class="flex gap-3"><div class="w-10 h-10 rounded-lg bg-brand-50 text-brand-600 flex items-center justify-center shrink-0"><i data-lucide="file-text" class="w-5 h-5"></i></div><div><p class="font-semibold text-slate-800">${esc(d.name)}</p><p class="text-sm text-slate-500">${esc(d.description || 'Tanpa deskripsi')} · ${esc(projectName(d.project_id))}${d._local?' · Lokal':''}</p></div></div><div class="flex gap-2 items-center">${d.file_url ? `<a href="${esc(d.file_url)}" target="_blank" class="resource-action edit" title="Buka dokumen"><i data-lucide="external-link" class="w-4 h-4"></i></a>` : ''}<button onclick="editDocument(${d.id})" class="resource-action edit" title="Edit dokumen"><i data-lucide="pencil" class="w-4 h-4"></i></button><button onclick="deleteDocument(${d.id})" class="resource-action delete" title="Hapus dokumen"><i data-lucide="trash-2" class="w-4 h-4"></i></button></div></div>`).join('') : '<div class="p-12 text-center text-slate-500">Dokumen tidak ditemukan.</div>';
            lucide.createIcons();
        }
        function noteCard(n, compact=false) {
            const id=esc(JSON.stringify(String(n.id)));
            const action=(fn,label,icon,cls='')=>`<button type="button" class="note-action ${cls}" onclick="${fn}(${id})" title="${label}" aria-label="${label}"><i data-lucide="${icon}" class="w-4 h-4"></i>${cls==='icon-only'?'':label}</button>`;
            const text=notePreview(n.content);
            const preview=text.length>240?text.slice(0,240).trimEnd()+'…':text;
            return `<article class="note-card note-compact ${compact?'note-in-project':''}">
                <header class="note-card-header"><div class="note-card-heading"><p class="note-project">${esc(projectName(n.project_id))}${n._local?" · Lokal":""}</p><h3 title="${esc(n.title)}">${esc(n.title)}</h3></div>
                <div class="note-card-tools">${action('editNote','Edit catatan','pencil','icon-only')}${action('deleteNote','Hapus catatan','trash-2','icon-only')}</div></header>
                <p class="note-card-preview">${esc(preview||'Catatan kosong')}</p>
                <footer class="note-card-footer">${action('viewNote','Baca lengkap','book-open','note-read')}${action('downloadNotePdf','PDF','file-down')}${action('downloadNoteWord','Word','file-text')}</footer>
            </article>`;
        }
        function renderNotes() {
            const target = document.getElementById('notesList'); if (!target) return;
            const filter=document.getElementById('noteProjectFilter')?.value || '', query=(document.getElementById('noteSearch')?.value || '').toLowerCase();
            const rows=notesData.filter(n=>(!filter || String(n.project_id)===filter) && `${n.title} ${notePreview(n.content)} ${projectName(n.project_id)}`.toLowerCase().includes(query));
            target.innerHTML = rows.length ? rows.map(n=>noteCard(n)).join('') : '<div class="col-span-full py-12 text-center text-slate-500">Catatan tidak ditemukan.</div>';
            lucide.createIcons();
        }
        function renderProjectResources(projectId) {
            const docs = documentsData.filter(d => String(d.project_id) === String(projectId));
            const notes = notesData.filter(n => String(n.project_id) === String(projectId));
            document.getElementById('projectDocumentsList').innerHTML = docs.length ? docs.map(d => `<div class="flex gap-2 items-center"><i data-lucide="file" class="w-4 h-4 text-brand-600 shrink-0"></i><span class="flex-1 truncate">${esc(d.name)}</span>${d.file_url ? `<a href="${esc(d.file_url)}" target="_blank" class="text-brand-600"><i data-lucide="external-link" class="w-3.5 h-3.5"></i></a>` : ''}<button onclick="editDocument(${d.id})" class="text-brand-600"><i data-lucide="pencil" class="w-3.5 h-3.5"></i></button><button onclick="deleteDocument(${d.id})" class="text-red-600"><i data-lucide="trash-2" class="w-3.5 h-3.5"></i></button></div>`).join('') : '<p class="text-slate-500 text-xs">Belum ada dokumen.</p>';
            document.getElementById('projectNotesList').innerHTML = notes.length ? notes.map(n=>noteCard(n,true)).join('') : '<p class="text-slate-500 text-xs">Belum ada catatan.</p>';
            lucide.createIcons();
        }

        async function renderTable() {
            const tableBody = document.getElementById('taskTableBody');
            const searchQ = document.getElementById('searchInput').value.toLowerCase();
            const filterProj = document.getElementById('filterProject').value;
            const filterStat = document.getElementById('filterStatus').value;
            const sortBy = document.getElementById('sortData').value;
            
            let filteredTasks = tasksCache.filter(t => {
                const proj = projectCache.find(p => p.id == t.project_id) || {};
                const projectName = (proj.name || "").toLowerCase();
                let matchSearch = t.title.toLowerCase().includes(searchQ) || (t.description || "").toLowerCase().includes(searchQ) || projectName.includes(searchQ);
                let matchProj = filterProj ? t.project_id == filterProj : true;
                let matchStat = filterStat ? t.status == filterStat : true;
                return (matchSearch && matchProj && matchStat);
            });
            const statusOrder = { progress: 1, todo: 2, done: 3 };
            filteredTasks.sort((a, b) => {
                if (statusOrder[a.status] !== statusOrder[b.status]) return statusOrder[a.status] - statusOrder[b.status];
                if (sortBy === "deadline_asc") return new Date(a.deadline) - new Date(b.deadline);
                if (sortBy === "deadline_description") return new Date(b.deadline) - new Date(a.deadline);
                if (sortBy === "newest") return b.id - a.id;
                return 0;
            });

            if (filteredTasks.length === 0) {
                tableBody.innerHTML = `<tr><td colspan="7" class="text-center py-12 text-slate-500">Tidak ada Task ditemukan.</td></tr>`;
                return;
            }

            let html = '';
            const today = new Date().toISOString().split('T')[0];

            filteredTasks.forEach(t => {
                let proj = projectCache.find(p => p.id == t.project_id) || { name: 'Unknown', color: '#ccc' };
                let deadlineBadge = '';
                if (t.status === 'done') deadlineBadge = `<span class="badge success"><i data-lucide="check" class="w-3 h-3"></i> Selesai</span>`;
                else if (t.deadline < today) deadlineBadge = `<span class="badge danger"><i data-lucide="alert-triangle" class="w-3 h-3"></i> Terlambat</span>`;
                else if (t.deadline === today) deadlineBadge = `<span class="badge warning"><i data-lucide="clock" class="w-3 h-3"></i> Hari Ini</span>`;
                else deadlineBadge = `<span class="text-sm text-slate-600">${t.deadline}</span>`;

                let progress = '';
                if (t.subtasks && t.subtasks.length > 0) {
                    let doneC = t.subtasks.filter(s => s.done).length;
                    progress = `<div class="text-[11px] mt-1 text-slate-400 flex items-center gap-1"><i data-lucide="list-checks" class="w-3 h-3"></i> ${Math.round((doneC / t.subtasks.length) * 100)}%</div>`;
                }

                let statusHtml = "";
                if (t.status === "todo") statusHtml = `<span class="badge warning status-toggle" onclick="toggleStatus(${t.id}, 'progress')">Todo</span>`;
                else if (t.status === "progress") statusHtml = `<span class="badge" style="background:#DBEAFE;color:#2563EB;" onclick="toggleStatus(${t.id}, 'done')">Progress</span>`;
                else statusHtml = `<span class="badge success status-toggle" onclick="toggleStatus(${t.id}, 'todo')">Done</span>`;

                let attArray = [];
                if (t.attachment) { try { attArray = JSON.parse(t.attachment); if(!Array.isArray(attArray)) attArray=[t.attachment]; } catch(e) { attArray = [t.attachment]; } }
                let lampiranHtml = attArray.length > 0 ? `<a href="${attArray[0]}" target="_blank" class="text-brand-600 text-sm hover:underline flex items-center gap-1"><i data-lucide="paperclip" class="w-3.5 h-3.5"></i> ${attArray.length} File</a>` : '-';

                html += `
                    <tr class="hover:bg-slate-50/80 transition-colors">
                        <td class="text-center px-5 py-4 align-middle"><input type="checkbox" class="custom-checkbox" ${t.status === 'done' ? 'checked' : ''} onclick="toggleStatus(${t.id}, '${t.status === 'done' ? 'todo' : 'done'}')"></td>
                        <td class="px-5 py-4 align-middle"><div class="flex flex-col gap-1 min-w-[200px] whitespace-normal"><span class="font-semibold text-slate-900">${t.title}</span>${t.description ? `<span class="text-xs text-slate-500 line-clamp-2 leading-relaxed">${t.description}</span>` : ''}${progress}</div></td>
                        <td class="px-5 py-4 align-middle"><span class="badge badge-project cursor-pointer hover:border-brand-500 hover:shadow-sm transition-all w-40 justify-start" onclick="openProject(${t.project_id})" title="${proj.name}"><i data-lucide="folder" class="w-3 h-3 shrink-0" style="color:${proj.color}"></i> <span class="truncate text-left w-full">${proj.name}</span></span></td>
                        <td class="px-5 py-4 align-middle">${deadlineBadge}</td>
                        <td class="px-5 py-4 align-middle">${statusHtml}</td>
                        <td class="px-5 py-4 align-middle">${lampiranHtml}</td>
                        <td class="px-5 py-4 align-middle"><div class="flex gap-2 flex-wrap">${subtaskButton(t)}<button class="action-btn" title="Edit task" onclick='editTask(${JSON.stringify(t).replace(/'/g, "&#39;")})'><i data-lucide="pencil" class="w-4 h-4"></i></button><button class="action-btn text-red-500 hover:text-red-700 hover:bg-red-50" onclick="confirmDelete(${t.id}, 'task')"><i data-lucide="trash-2" class="w-4 h-4"></i></button></div></td>
                    </tr>`;
            });
            tableBody.innerHTML = html; lucide.createIcons();
        }

        async function renderProjects() { /* ... existing renderProjects ... */ 
            const container = document.getElementById("projectList");
            const projects = projectCache; const tasks = tasksCache;
            
            if (projects.length === 0) {
                container.innerHTML = `<div class="col-span-full flex flex-col items-center justify-center py-16 bg-white rounded-2xl border border-slate-200 border-dashed"><i data-lucide="folder-open" class="w-12 h-12 text-slate-300 mb-4"></i><h3 class="text-lg font-bold text-slate-700 mb-1">Belum Ada Project</h3><p class="text-slate-500 text-sm mb-6">Silakan tambahkan project pertama Anda.</p><button onclick="openProjectModal()" class="btn btn-outline"><i data-lucide="plus" class="w-4 h-4"></i> Tambah Project</button></div>`;
                lucide.createIcons(); return;
            }
                
            let html = "";
            projects.forEach(p => {
                const summaryTasks = [...tasks, ...archivedTasksCache.filter(t => t.status === "done")];
                const total = summaryTasks.filter(t => t.project_id == p.id).length;
                const todo = tasks.filter(t => t.project_id == p.id && t.status == "todo").length;
                const progress = tasks.filter(t => t.project_id == p.id && t.status == "progress").length;
                const done = summaryTasks.filter(t => t.project_id == p.id && t.status == "done").length;
                const percent = total == 0 ? 0 : Math.round(((done * 1) + (progress * 0.5)) / total * 100);
                const nearest = tasks.filter(t => t.project_id == p.id).sort((a,b) => new Date(a.deadline) - new Date(b.deadline))[0];
                const dateDisplay = nearest ? new Date(nearest.deadline).toLocaleDateString("id-ID", { day:"2-digit", month:"short", year:"numeric" }) : "-";
                const projColor = p.color || "#3b82f6";
                    
                html += `<div class="bg-white rounded-2xl p-6 border border-slate-200 shadow-sm hover:shadow-lg transition-all duration-300 relative overflow-hidden group flex flex-col h-full cursor-pointer" onclick="openProject(${p.id})"><div class="absolute top-0 left-0 w-full h-1.5" style="background-color: ${projColor}"></div><div class="flex-1"><h4 class="font-bold text-slate-900 text-lg mb-1 group-hover:opacity-80 transition-opacity" style="color: ${projColor}">${p.name}</h4><p class="text-sm text-slate-500 mb-6 line-clamp-2 min-h-[40px]">${p.description || "-"}</p><div class="mb-5"><div class="flex justify-between items-end mb-2"><span class="text-[11px] font-medium text-slate-400 uppercase tracking-wider">${done} dari ${total} Task selesai</span><span class="text-sm font-bold" style="color: ${projColor}">${percent}%</span></div><div class="w-full h-2 bg-slate-100 rounded-full overflow-hidden"><div class="h-full rounded-full transition-all duration-500 ease-out" style="width: ${percent}%; background-color: ${projColor}"></div></div></div><div class="space-y-2 text-sm mb-6 bg-slate-50 p-3 rounded-xl border border-slate-100"><div class="flex justify-between items-center text-slate-600"><span class="text-xs">Todo :</span><span class="font-semibold text-slate-900">${todo}</span></div><div class="flex justify-between items-center text-slate-600"><span class="text-xs">Progress :</span><span class="font-semibold text-slate-900">${progress}</span></div><div class="flex justify-between items-center text-slate-600"><span class="text-xs">Done :</span><span class="font-semibold text-slate-900">${done}</span></div></div></div><div class="mt-auto pt-4 border-t border-slate-100"><div class="flex items-center gap-2 text-xs font-medium text-slate-500 mb-4 w-fit px-3 py-1.5 rounded-lg bg-slate-50 border border-slate-100"><i data-lucide="calendar" class="w-3.5 h-3.5 text-slate-400"></i> ${dateDisplay}</div><div class="flex gap-3"><button onclick="event.stopPropagation(); editProject(${JSON.stringify(p).replace(/'/g, "&#39;")})" class="flex-1 flex items-center justify-center gap-1.5 py-2 rounded-lg bg-brand-50 text-brand-600 hover:bg-brand-100 text-sm font-semibold transition-colors"><i data-lucide="pencil" class="w-4 h-4"></i> Edit</button><button onclick="event.stopPropagation(); confirmDelete(${p.id}, 'project')" class="flex-1 flex items-center justify-center gap-1.5 py-2 rounded-lg bg-red-50 text-red-600 hover:bg-red-100 text-sm font-semibold transition-colors"><i data-lucide="trash-2" class="w-4 h-4"></i> Hapus</button></div></div></div>`;
            });
            container.innerHTML = html; lucide.createIcons();
        }

        async function openProject(projectId){
            currentProjectId = projectId;
            const project = projectCache.find(p=>p.id==projectId); if (!project) return;
            const tasks = tasksCache.filter(t=>t.project_id==projectId);
            
            ['dashboardPage','projectPage','taskPage','kanbanPage','archivePage','documentsPage','notesPage','reportsPage'].forEach(id => document.getElementById(id).style.display='none');
            document.getElementById("projectDetailPage").style.display="block";
            
            document.getElementById("mainHeaderTitle").innerText = project.name;
            document.getElementById("mainHeaderDesc").innerText = project.description || "Detail pekerjaan untuk project ini.";
            document.getElementById("btnEditProjectDetail").style.display = "inline-flex";
            document.getElementById("btnEditProjectDetail").onclick = () => { editProject(project); };

            renderProjectCards(tasks); renderProjectResources(projectId); activateMenu(document.getElementById("menu-project"));
        }

        function renderProjectCards(tasks) {
            const container = document.getElementById("projectTaskCards");
            if (tasks.length === 0) { container.innerHTML = `<div class="col-span-full text-center py-10 text-slate-500">Belum ada task di project ini.</div>`; return; }
            let html = "";
            tasks.forEach(task => {
                let attArray = []; if (task.attachment) { try { attArray = JSON.parse(task.attachment); if(!Array.isArray(attArray)) attArray=[task.attachment]; } catch(e) { attArray = [task.attachment]; } }
                let attachmentsHTML = attArray.length > 0 ? `<div class="mt-3 pt-3 border-t border-slate-100"><div class="flex flex-wrap gap-2">` + attArray.map((url, i) => `<a href="${url}" target="_blank" class="text-xs bg-slate-50 text-slate-600 px-2 py-1 rounded border border-slate-200 flex items-center gap-1 hover:bg-slate-100 transition-colors"><i data-lucide="paperclip" class="w-3 h-3"></i> File ${i+1}</a>`).join("") + `</div></div>` : "";
                let subtasksHTML = `<div class="mt-3">${subtaskButton(task)}</div>`;
                
                html += `<div class="bg-white rounded-xl p-5 border border-slate-200 shadow-sm flex flex-col justify-between hover:shadow-md transition-all"><div><h3 class="font-bold text-slate-900">${task.title}</h3><p class="text-sm text-slate-500 mt-1">${task.description || "-"}</p>${subtasksHTML}${attachmentsHTML}</div><div class="mt-4 pt-4 border-t border-slate-50 flex items-center justify-between"><div class="flex flex-wrap gap-2"><span class="text-[11px] bg-slate-50 border border-slate-100 text-slate-600 px-2 py-1 rounded-md flex items-center gap-1"><i data-lucide="calendar" class="w-3 h-3"></i> ${task.deadline}</span><span class="text-[11px] bg-brand-50 text-brand-600 px-2 py-1 rounded-md font-medium uppercase">${task.status}</span></div><div class="flex items-center gap-1">${task.status !== "done" ? `<button class="action-btn" title="Tandai selesai" onclick="toggleStatus(${task.id}, 'done')"><i data-lucide="check-circle" class="w-4 h-4"></i></button>` : ""}<button class="p-1.5 text-slate-400 hover:text-brand-600 hover:bg-brand-50 rounded-md transition-colors" onclick='editTask(${JSON.stringify(task).replace(/'/g, "&#39;")})'><i data-lucide="pencil" class="w-3.5 h-3.5"></i></button><button class="p-1.5 text-slate-400 hover:text-red-600 hover:bg-red-50 rounded-md transition-colors" onclick="confirmDelete(${task.id}, 'task')"><i data-lucide="trash-2" class="w-3.5 h-3.5"></i></button></div></div></div>`;
            });
            container.innerHTML = html; lucide.createIcons();
        }

        function getSubtasks(task) {
            return Array.isArray(task?.subtasks) ? task.subtasks.map(st => ({...st, title: String(st.title || ''), done: !!st.done, deadline: st.deadline || ''})) : [];
        }
        function subtaskButton(task, compact = false) {
            const items = getSubtasks(task), done = items.filter(st => st.done).length;
            return `<button type="button" class="subtask-action" title="Detail subtask" onclick="event.stopPropagation(); openSubtaskModal(${task.id})"><i data-lucide="list-checks" class="w-4 h-4"></i> ${compact ? '' : 'Subtask '}${done}/${items.length}</button>`;
        }
        function updateDraftSummary() {
            document.getElementById('draftSubtaskSummary').textContent = draftSubtasks.filter(st => st.done).length + '/' + draftSubtasks.length + ' selesai';
        }
        function openSubtaskModal(taskId = null, readOnly = false) {
            const task = taskId == null ? null : [...tasksCache, ...archivedTasksCache].find(t => String(t.id) === String(taskId));
            if (taskId != null && !task) return showToast('Task tidak ditemukan', 'danger');
            const parentDeadline = taskId == null ? document.getElementById('taskDeadline').value : (task?.deadline || '');
            const items = task ? getSubtasks(task) : draftSubtasks.map(st => ({...st}));
            subtaskContext = { taskId, parentDeadline, readOnly: readOnly || !!task?.archived, items: items.map(st => ({...st,deadline:st.deadline || parentDeadline})) };
            document.getElementById('subtaskTaskTitle').textContent = task?.title || document.getElementById('taskTitle').value || 'Task baru';
            document.getElementById('subtaskAddButton').hidden = subtaskContext.readOnly;
            document.getElementById('subtaskSaveButton').hidden = subtaskContext.readOnly;
            renderSubtaskEditor();
            document.getElementById('subtaskModal').classList.add('active');
        }
        function renderSubtaskEditor() {
            if (!subtaskContext) return;
            const {items,readOnly} = subtaskContext;
            const today = localDate();
            document.getElementById('subtaskProgress').textContent = items.filter(st => st.done).length + ' dari ' + items.length + ' selesai';
            document.getElementById('subtaskEditor').innerHTML = items.length ? items.map((st,i) => {
                const badge = st.done ? 'Selesai' : st.deadline && st.deadline < today ? 'Terlambat' : st.deadline === today ? 'Hari ini' : st.deadline ? 'Terjadwal' : 'Belum ada deadline';
                return `<div class="subtask-entry"><div class="subtask-entry-main"><input type="checkbox" class="custom-checkbox" aria-label="Subtask selesai" ${st.done?'checked':''} ${readOnly?'disabled':''} onchange="editSubtaskField(${i},'done',this.checked)"><input class="form-control subtask-title" placeholder="Nama subtask" aria-label="Nama subtask" value="${esc(st.title)}" ${readOnly?'readonly':''} oninput="editSubtaskField(${i},'title',this.value)"><button type="button" class="action-btn text-red-600" title="Hapus subtask" ${readOnly?'hidden':''} onclick="removeSubtask(${i})"><i data-lucide="trash-2" class="w-4 h-4"></i></button></div><div class="subtask-entry-date"><label>Deadline</label><input type="date" class="form-control" aria-label="Deadline subtask" value="${esc(st.deadline)}" ${readOnly?'readonly':''} onchange="editSubtaskField(${i},'deadline',this.value)"><span class="subtask-date-badge ${badge==='Terlambat'?'is-late':''}">${badge}</span></div></div>`;
            }).join('') : '<p class="text-sm text-slate-500 py-4 text-center">Belum ada subtask.</p>';
            lucide.createIcons();
        }
        function localDate() { const parts=Object.fromEntries(new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Jakarta',year:'numeric',month:'2-digit',day:'2-digit'}).formatToParts(new Date()).map(p=>[p.type,p.value])); return parts.year+'-'+parts.month+'-'+parts.day; }
        function editSubtaskField(i,field,value) {
            if (!subtaskContext || subtaskContext.readOnly || !subtaskContext.items[i]) return;
            subtaskContext.items[i][field] = value;
            if (field !== 'title') renderSubtaskEditor();
        }
        function addSubtask() {
            if (!subtaskContext || subtaskContext.readOnly) return;
            subtaskContext.items.push({title:'',done:false,deadline:subtaskContext.parentDeadline || ''}); renderSubtaskEditor();
            document.querySelector('#subtaskEditor .subtask-entry:last-child .subtask-title')?.focus();
        }
        function removeSubtask(i) { if(subtaskContext && !subtaskContext.readOnly) {subtaskContext.items.splice(i,1);renderSubtaskEditor();} }
        function closeSubtaskModal() { closeModal('subtaskModal'); subtaskContext = null; }
        async function saveSubtasks() {
            if (!subtaskContext || subtaskContext.readOnly) return;
            const {taskId,items} = subtaskContext;
            if (items.some(st => !st.title.trim())) return showToast('Nama tiap subtask wajib diisi.', 'danger');
            const rows = items.map(st => ({...st,title:st.title.trim(),deadline:st.deadline || subtaskContext.parentDeadline || '',done:!!st.done}));
            if (taskId != null && rows.some(st => !st.deadline)) return showToast('Deadline tiap subtask wajib diisi.', 'danger');
            if (taskId == null) { draftSubtasks=rows; updateDraftSummary(); closeSubtaskModal(); return; }
            const button=document.getElementById('subtaskSaveButton');
            button.disabled=true;
            try { await updateTaskRow(taskId,{subtasks:rows}); closeSubtaskModal(); showToast('Subtask disimpan','success'); await refreshAll(); }
            catch(e) { showToast('Gagal menyimpan subtask: '+e.message,'danger'); }
            finally {button.disabled=false;}
        }

        function backToProjects() { currentProjectId = null; document.getElementById("projectDetailPage").style.display="none"; document.getElementById("projectPage").style.display="block"; document.getElementById("mainHeaderTitle").innerText="Project"; document.getElementById("mainHeaderDesc").innerText="Kelola seluruh project."; }

        async function renderArchive(){
            const tasks=archivedTasksCache;
            const container = document.getElementById("archiveTableBody");
            if(!tasks || tasks.length === 0){ container.innerHTML = `<tr><td colspan="6" class="text-center py-12 text-slate-500">Belum ada data arsip.</td></tr>`; return; }
            
            const keyword = document.getElementById("archiveSearch").value.toLowerCase();
            let html = "";
            tasks.filter(t => { const proj = projectCache.find(p => p.id == t.project_id); return t.title.toLowerCase().includes(keyword) || (proj?.name || "").toLowerCase().includes(keyword); }).forEach(task => {
                const project = projectCache.find(p=>p.id==task.project_id); const archivedDate = task.archived_at ? new Date(task.archived_at).toLocaleDateString("id-ID", { day:"2-digit", month:"short", year:"numeric" }) : "-";
                html += `<tr class="hover:bg-slate-50/80 transition-colors"><td class="px-5 py-4 align-middle"><div class="font-semibold text-slate-900">${task.title}</div><div class="text-xs text-slate-500 mt-1 max-w-[250px] truncate">${task.description || "-"}</div></td><td class="px-5 py-4 align-middle"><span class="badge badge-project w-40 justify-start" title="${project?.name || "-"}"><i data-lucide="folder" class="w-3 h-3 shrink-0"></i> <span class="truncate text-left w-full">${project?.name || "-"}</span></span></td><td class="px-5 py-4 align-middle"><span class="text-xs uppercase font-semibold text-slate-500">${task.status}</span></td><td class="px-5 py-4 align-middle text-sm text-slate-600">${task.deadline || "-"}</td><td class="px-5 py-4 align-middle text-sm text-slate-600">${archivedDate}</td><td class="px-5 py-4 align-middle"><div class="flex gap-2 flex-wrap">${subtaskButton(task)}<button class="bg-white border border-slate-200 hover:bg-slate-50 text-slate-700 px-3 py-1.5 rounded-lg text-xs font-semibold flex items-center justify-center gap-1 transition" onclick="restoreTask(${task.id})"><i data-lucide="rotate-ccw" class="w-3.5 h-3.5"></i> Restore</button><button class="bg-white border border-red-200 hover:bg-red-50 text-red-600 px-3 py-1.5 rounded-lg text-xs font-semibold flex items-center justify-center gap-1 transition" onclick="deleteForever(${task.id})"><i data-lucide="trash" class="w-3.5 h-3.5"></i> Hapus</button></div></td></tr>`;
            });
            container.innerHTML = html; lucide.createIcons();
        }

        function handleSearch() { clearTimeout(searchTimeout); searchTimeout = setTimeout(() => { renderTable(); }, 300); }
        function resetFilters() { document.getElementById('searchInput').value = ''; document.getElementById('filterProject').value = ''; document.getElementById('filterStatus').value = ''; document.getElementById('sortData').value = 'deadline_asc'; renderTable(); }
        function activateMenu(el) {
            document.querySelectorAll(".menu-item").forEach(m => { m.classList.remove("bg-brand-50", "text-brand-600", "active-menu"); m.classList.add("text-slate-600"); const icon = m.querySelector('i'); if(icon) { icon.classList.remove("text-brand-600"); icon.classList.add("text-slate-400"); } });
            el.classList.remove("text-slate-600"); el.classList.add("bg-brand-50", "text-brand-600", "active-menu"); const activeIcon = el.querySelector('i'); if(activeIcon) { activeIcon.classList.remove("text-slate-400"); activeIcon.classList.add("text-brand-600"); }
        }
        function hideAllPages() { ['dashboardPage','taskPage','kanbanPage','projectPage','projectDetailPage','archivePage','documentsPage','notesPage','reportsPage'].forEach(id => document.getElementById(id).style.display='none'); }

        async function showDashboard(e) { if(e) e.preventDefault(); activateMenu(document.getElementById("menu-dashboard")||e.currentTarget); document.getElementById("mainHeaderTitle").innerText = "Dashboard"; document.getElementById("mainHeaderDesc").innerText = "Ringkasan aktivitas dan pekerjaan Anda."; hideAllPages(); document.getElementById("dashboardPage").style.display="block"; await refreshAll(); }
        async function showAllTasks(e) { if(e) e.preventDefault(); activateMenu(document.getElementById("menu-semua-task")||e.currentTarget); document.getElementById("mainHeaderTitle").innerText = "Semua Task"; document.getElementById("mainHeaderDesc").innerText = "Kelola semua tugas dari berbagai project dalam satu tempat."; hideAllPages(); document.getElementById("taskPage").style.display="block"; await refreshAll(); }
        async function showKanban(e) { if(e) e.preventDefault(); activateMenu(document.getElementById("menu-kanban")||e.currentTarget); document.getElementById("mainHeaderTitle").innerText = "Papan Kanban"; document.getElementById("mainHeaderDesc").innerText = "Kelola progres pekerjaan Anda dengan tampilan papan visual interaktif."; hideAllPages(); document.getElementById("kanbanPage").style.display="block"; await refreshAll(); }
        async function showProjects(e) { if(e) e.preventDefault(); activateMenu(document.getElementById("menu-project")||e.currentTarget); document.getElementById("mainHeaderTitle").innerText = "Project"; document.getElementById("mainHeaderDesc").innerText = "Kelola seluruh project."; hideAllPages(); document.getElementById("projectPage").style.display="block"; await refreshAll(); }
        async function showArchive(e) { if(e) e.preventDefault(); activateMenu(document.getElementById("menu-arsip")||e.currentTarget); document.getElementById("mainHeaderTitle").innerText = "Arsip Task"; document.getElementById("mainHeaderDesc").innerText = "Task yang telah diarsipkan masih dapat dipulihkan."; hideAllPages(); document.getElementById("archivePage").style.display="block"; await refreshAll(); }
        async function showDocuments(e) { if(e) e.preventDefault(); activateMenu(document.getElementById('menu-documents')); document.getElementById('mainHeaderTitle').innerText = 'Dokumen'; document.getElementById('mainHeaderDesc').innerText = 'Arsip dokumen setiap project.'; hideAllPages(); document.getElementById('documentsPage').style.display='block'; await loadResources(); }
        async function showNotes(e) { if(e) e.preventDefault(); activateMenu(document.getElementById('menu-notes')); document.getElementById('mainHeaderTitle').innerText = 'Catatan'; document.getElementById('mainHeaderDesc').innerText = 'Catatan terhubung ke project.'; hideAllPages(); document.getElementById('notesPage').style.display='block'; await loadResources(); }
        async function showReports(e) { if(e) e.preventDefault(); activateMenu(document.getElementById('menu-reports')); document.getElementById('mainHeaderTitle').innerText='Laporan'; document.getElementById('mainHeaderDesc').innerText='Ringkasan project dan task yang dapat diunduh.'; hideAllPages(); document.getElementById('reportsPage').style.display='block'; await refreshAll(); }

        function askDone(title) {
            if (doneResolve) return Promise.resolve(false);
            document.getElementById('doneTaskTitle').textContent=title;
            document.getElementById('doneModal').classList.add('active');
            return new Promise(resolve => { doneResolve=resolve; });
        }
        function resolveDone(accepted) {
            closeModal('doneModal'); const resolve=doneResolve; doneResolve=null; if(resolve) resolve(accepted);
        }
        async function updateTaskRow(id, values) {
            const {data,error} = await client.from('tasks').update(values).eq('id',id).select('id').single();
            if(error || !data) throw error || new Error('Tidak ada task yang diperbarui');
            return data;
        }
        function archiveValues() { return {archived:true,archived_at:new Date().toISOString()}; }
        async function toggleStatus(id, newStatus) {
            const task=tasksCache.find(t => String(t.id)===String(id));
            if(!task || !['todo','progress','done'].includes(newStatus)) return;
            if(newStatus === 'done' && !await askDone(task.title)) {renderTable();renderKanban();return;}
            if(newStatus !== 'done' && task.status===newStatus) return;
            try {
                await updateTaskRow(id,{status:newStatus,...(newStatus==='done'?archiveValues():{})});
                showToast(newStatus==='done'?'Task selesai dan dipindahkan ke arsip':'Status berhasil diubah','success');
                await refreshAll();
            } catch(e) {showToast('Gagal mengubah status: '+e.message,'danger'); renderTable();renderKanban();}
        }

        function openProjectModal() { document.getElementById('project_id').value = ''; document.getElementById('projectName').value = ''; document.getElementById('projectDesc').value = ''; document.getElementById('projectModalTitle').innerText = 'Tambah Project Baru'; document.getElementById('projectModal').classList.add('active'); }
        function editProject(project) { document.getElementById("projectModal").classList.add("active"); document.getElementById("projectModalTitle").innerText = "Edit Info Project"; document.getElementById("project_id").value = project.id; document.getElementById("projectName").value = project.name; document.getElementById("projectDesc").value = project.description || ""; document.querySelectorAll(".color-btn").forEach(btn => { btn.classList.remove("active"); if(btn.dataset.color == project.color) btn.classList.add("active"); }); }
        function selectColor(el) { document.querySelectorAll('.color-btn').forEach(btn => btn.classList.remove('active')); el.classList.add('active'); }
        async function saveProject() {
            const name = document.getElementById('projectName').value; if (!name) return showToast("Nama project wajib diisi", "danger");
            const data = { id: document.getElementById('project_id').value || null, name: name, description: document.getElementById('projectDesc').value, color: document.querySelector('.color-btn.active').getAttribute('data-color'), };
            try { const result = data.id ? await client.from("projects").update({name:data.name,description:data.description,color:data.color}).eq("id",data.id).select("id").single() : await client.from("projects").insert([{name:data.name,description:data.description,color:data.color}]).select("id").single(); if(result.error||!result.data)throw result.error||new Error("Project tidak tersimpan"); showToast(data.id ? "Project diperbarui" : "Project ditambahkan", "success"); closeModal("projectModal"); await refreshAll(); } catch (err) { showToast(err.message, "danger"); }
        }

        window.handleFileChange = function(event) {
            const fileInput = event.target; let totalSize = 0; Array.from(fileInput.files).forEach(f => totalSize += f.size);
            if (totalSize > 10 * 1024 * 1024) { showToast("Total ukuran file baru maksimal 10MB", "danger"); fileInput.value = ''; }
            renderAttachmentUI();
        }
        function renderAttachmentUI() {
            const container = document.getElementById('currentFileDisplay'); let html = '';
            existingAttachments.forEach((url, i) => {
                let fileName = url.split('/').pop().split('?')[0] || `Lampiran ${i+1}`; try { fileName = decodeURIComponent(fileName); } catch(e){}
                fileName = fileName.replace(/^\d+_/, '');
                html += `<div class="flex items-center justify-between text-xs bg-slate-50 p-2 rounded mb-1 border border-slate-200"><a href="${url}" target="_blank" class="text-brand-600 truncate flex-1 flex items-center gap-1 hover:underline"><i data-lucide="paperclip" class="w-3 h-3"></i> ${fileName}</a><button type="button" class="text-red-500 hover:text-red-700 ml-2 p-1 bg-white border border-red-100 rounded" onclick="removeExistingAttachment(${i})" title="Hapus File"><i data-lucide="x" class="w-3 h-3"></i></button></div>`;
            });
            const fileInput = document.getElementById('taskFile');
            if (fileInput && fileInput.files.length > 0) {
                Array.from(fileInput.files).forEach((file) => { html += `<div class="flex items-center justify-between text-xs bg-blue-50 p-2 rounded mb-1 border border-blue-100"><span class="text-blue-700 truncate flex-1 flex items-center gap-1"><i data-lucide="upload-cloud" class="w-3 h-3"></i> ${file.name} (Akan Diupload)</span></div>`; });
            }
            container.innerHTML = html; lucide.createIcons();
        }
        window.removeExistingAttachment = function(index) { existingAttachments.splice(index, 1); renderAttachmentUI(); }

        function openTaskModal() {
            document.getElementById('taskWorkYear').value=selectedWorkYear; document.getElementById('carryTaskButton').hidden=true;
            existingAttachments = []; document.getElementById('taskId').value = ''; document.getElementById('taskTitle').value = ''; document.getElementById('taskDesc').value = ''; document.getElementById('taskDeadline').value = ''; document.getElementById('taskFile').value = ''; draftSubtasks = []; updateDraftSummary(); document.getElementById('taskStatus').value = 'todo'; document.getElementById('taskModalTitle').innerText = 'Tambah Task Baru'; renderAttachmentUI();
            if (document.getElementById('taskProject').options.length === 0) { showToast("Silakan buat Project terlebih dahulu", "warning"); return; }
            if(currentProjectId && document.getElementById("projectDetailPage").style.display==="block") document.getElementById("taskProject").value = currentProjectId;
            document.getElementById('taskModal').classList.add('active');
        }

        function editTask(task) {
            openTaskModal(); document.getElementById('taskWorkYear').value=recordWorkYear(task); document.getElementById('carryTaskButton').hidden=!!task.archived||!['todo','progress'].includes(task.status); document.getElementById('taskModalTitle').innerText = 'Edit Task'; document.getElementById('taskId').value = task.id; document.getElementById('taskProject').value = task.project_id; document.getElementById('taskTitle').value = task.title; document.getElementById('taskDeadline').value = task.deadline; document.getElementById('taskDesc').value = task.description; document.getElementById("taskStatus").value= task.status;
            existingAttachments = [];
            if (task.attachment) { try { const parsed = JSON.parse(task.attachment); if (Array.isArray(parsed)) existingAttachments = parsed; else existingAttachments = [task.attachment]; } catch(e) { existingAttachments = [task.attachment]; } }
            renderAttachmentUI();
            draftSubtasks = getSubtasks(task); updateDraftSummary();
        }

        

        async function uploadAttachment(file){ if(!file) return ""; const fileName=`${Date.now()}_${file.name.replace(/\s+/g, '_')}`; const {error}=await client.storage.from("attachments").upload(fileName,file,{upsert:true}); if(error) throw error; return client.storage.from("attachments").getPublicUrl(fileName).data.publicUrl; }

        async function saveTask() {
            const title = document.getElementById('taskTitle').value.trim(), project_id = document.getElementById('taskProject').value, deadline = document.getElementById('taskDeadline').value;
            const work_year=Number(document.getElementById('taskWorkYear').value);
            if (!title || !project_id || !deadline || !validWorkYear(work_year)) return showToast("Mohon lengkapi field wajib, termasuk tahun kerja 1900–9999", "danger");
            const btn = document.getElementById('btnSaveTask'); if(btn.disabled)return;
            const status = document.getElementById('taskStatus').value;
            btn.disabled = true; btn.textContent = 'Menyimpan...';
            try {
                if(status==='done' && !await askDone(title)) return;
                const finalAttachments=[...existingAttachments], fileInput=document.getElementById('taskFile');
                for(const file of fileInput.files) finalAttachments.push(await uploadAttachment(file));
                const data={project_id:Number(project_id),work_year,title,deadline,description:document.getElementById('taskDesc').value,subtasks:draftSubtasks.map(st=>({...st,deadline:st.deadline || deadline})),attachment:finalAttachments.length?JSON.stringify(finalAttachments):null,status,...(status==='done'?archiveValues():{})};
                const id=document.getElementById('taskId').value;
                if(id) await updateTaskRow(id,data);
                else {const result=await client.from('tasks').insert([data]).select('id').single();if(result.error || !result.data)throw result.error || new Error('Data tidak tersimpan');}
                showToast((status==='done'?'Task selesai dan dipindahkan ke arsip':'Task disimpan')+' · Tahun '+work_year,'success');
                closeModal('taskModal'); await refreshAll();
            } catch(e) {showToast('Gagal menyimpan task: '+e.message+(String(e.message).includes('work_year')?' · Jalankan migrasi Tahun Kerja di Supabase.':''),'danger');}
            finally {btn.textContent='Simpan Task';btn.disabled=false;}
        }

        async function carryTaskNextYear() {
            const id=document.getElementById('taskId').value, task=tasksCache.find(t=>String(t.id)===String(id));
            if(!task || !['todo','progress'].includes(task.status) || task.archived)return;
            const origin=recordWorkYear(task), target=origin+1;
            if(!validWorkYear(target))return showToast('Tahun tujuan tidak valid','danger');
            if(!confirm(`Teruskan task dari tahun ${origin} ke ${target}? Task dipindahkan, tidak diduplikasi. Deadline dan subtask tetap. Perubahan lain yang belum disimpan akan dibuang.`))return;
            const button=document.getElementById('carryTaskButton'), save=document.getElementById('btnSaveTask');
            if(button.disabled||save.disabled)return;
            button.disabled=true;save.disabled=true;
            try {await updateTaskRow(id,{work_year:target});closeModal('taskModal');selectedWorkYear=target;await refreshAll();showToast('Task diteruskan ke tahun '+target,'success');}
            catch(e){showToast('Gagal meneruskan task: '+e.message,'danger');}
            finally{button.disabled=false;save.disabled=false;}
        }

        function projectHasOtherYears(id) {
            return [...allTasks,...allArchivedTasks].some(t=>String(t.project_id)===String(id)&&recordWorkYear(t)!==selectedWorkYear)
                || [...allDocuments,...allNotes].some(r=>String(r.project_id)===String(id)&&recordWorkYear(r,'resource')!==selectedWorkYear);
        }
        function confirmDelete(id,type){
            const project=type==='project';
            if(project && projectHasOtherYears(id))return showToast('Project memiliki data di tahun lain dan tidak dapat dihapus dari tahun ini.','warning');
            document.getElementById('deleteTargetId').value=id;document.getElementById('deleteTargetType').value=type;
            document.getElementById('deleteModalTitle').textContent=project?'Hapus Project Permanen':'Tindakan Task';
            document.getElementById('deleteMsg').textContent=project?'Project bersifat lintas tahun. Project dan seluruh task di semua tahun akan dihapus permanen dan tidak dapat dipulihkan.':'Pilih arsipkan untuk menyimpan task, atau hapus permanen jika tidak dibutuhkan lagi.';
            document.getElementById('deleteConfirmButton').textContent=project?'Hapus Permanen':'Arsipkan';
            document.getElementById('deletePermanentButton').hidden=project;
            document.getElementById('deleteModal').classList.add('active');
        }
        async function executeDelete(permanent=false){
            const id=document.getElementById('deleteTargetId').value,type=document.getElementById('deleteTargetType').value;
            const buttons=[document.getElementById('deleteConfirmButton'),document.getElementById('deletePermanentButton')];
            if(buttons.some(b=>b.disabled))return;
            if(type==='project' && projectHasOtherYears(id))return showToast('Project memiliki data lintas tahun dan tidak dapat dihapus.','warning');
            if(type==='task' && permanent && !confirm('Hapus task ini permanen? Data tidak dapat dikembalikan.'))return;
            buttons.forEach(b=>b.disabled=true);
            try{
                if(type==='task'){
                    if(permanent){const r=await client.from('tasks').delete().eq('id',id).select('id').single();if(r.error||!r.data)throw r.error||new Error('Task tidak terhapus');}
                    else await updateTaskRow(id,archiveValues());
                    showToast(permanent?'Task dihapus permanen':'Task diarsipkan','success');
                }else{
                    const taskResult=await client.from('tasks').delete().eq('project_id',id);if(taskResult.error)throw taskResult.error;
                    const projectResult=await client.from('projects').delete().eq('id',id).select('id').single();if(projectResult.error||!projectResult.data)throw projectResult.error||new Error('Project tidak terhapus');
                    showToast('Project dihapus permanen','success');
                }
                closeModal('deleteModal');await refreshAll();
            }catch(e){showToast('Operasi gagal: '+e.message,'danger');}
            finally{buttons.forEach(b=>b.disabled=false);}
        }

        function openDocumentModal(projectId = '') { document.getElementById('documentWorkYear').value=selectedWorkYear; document.getElementById('documentId').value = ''; document.getElementById('documentName').value = ''; document.getElementById('documentDescription').value = ''; document.getElementById('documentUrl').value = ''; document.getElementById('documentExistingUrl').value=''; document.getElementById('documentFile').value=''; document.getElementById('documentProject').value = projectId || ''; document.getElementById('documentModalTitle').innerText = 'Tambah Dokumen'; document.getElementById('documentModal').classList.add('active'); }
        function editDocument(id) { const d = documentsData.find(x => String(x.id) === String(id)); if (!d) return; document.getElementById('documentWorkYear').value=recordWorkYear(d,'document'); document.getElementById('documentId').value=d.id; document.getElementById('documentProject').value=d.project_id; document.getElementById('documentName').value=d.name; document.getElementById('documentDescription').value=d.description || ''; document.getElementById('documentUrl').value=d.file_url || ''; document.getElementById('documentExistingUrl').value=d.file_url || ''; document.getElementById('documentFile').value=''; document.getElementById('documentModalTitle').innerText='Edit Dokumen'; document.getElementById('documentModal').classList.add('active'); }
        async function saveDocument() {
            const id=document.getElementById('documentId').value,input=document.getElementById('documentFile');
            const work_year=Number(document.getElementById('documentWorkYear').value);
            const data={work_year,project_id:Number(document.getElementById('documentProject').value),name:document.getElementById('documentName').value.trim(),description:document.getElementById('documentDescription').value.trim(),file_url:document.getElementById('documentUrl').value.trim()||document.getElementById('documentExistingUrl').value};
            if(!validWorkYear(work_year)||!data.project_id||!data.name)return showToast('Project, nama dokumen, dan tahun kerja wajib diisi','danger');
            const existing=allDocuments.find(d=>String(d.id)===String(id));
            try {
                if(input.files[0]){if(input.files[0].size>10*1024*1024)return showToast('Ukuran dokumen maksimal 10MB','danger');data.file_url=await uploadAttachment(input.files[0]);}
                if(existing?._local){saveLocalRows('documents',localRows('documents').map(d=>String(d.id)===String(id)?{...d,...data}:d));showToast('Dokumen lokal diperbarui (belum tersinkronisasi)','warning');}
                else {const result=id?await client.from('documents').update(data).eq('id',id).select('id').single():await client.from('documents').insert([data]).select('id').single();if(result.error||!result.data)throw result.error||new Error('Dokumen tidak tersimpan');showToast('Dokumen disimpan · Tahun '+work_year,'success');}
                closeModal('documentModal');await loadResources();if(currentProjectId)renderProjectResources(currentProjectId);
            }catch(e){showToast('Gagal menyimpan dokumen: '+e.message,'danger');}
        }
        async function deleteDocument(id) {
            if(!confirm('Hapus dokumen ini?'))return;
            const d=allDocuments.find(row=>String(row.id)===String(id));
            try{if(d?._local)saveLocalRows('documents',localRows('documents').filter(row=>String(row.id)!==String(id)));
            else{const r=await client.from('documents').delete().eq('id',id).select('id').single();if(r.error||!r.data)throw r.error||new Error('Dokumen tidak terhapus');}
            await loadResources();if(currentProjectId)renderProjectResources(currentProjectId);}catch(e){showToast('Gagal menghapus dokumen: '+e.message,'danger');}
        }
        let noteSavedRange = null;
        function noteKeepSelection(event) { const selection=window.getSelection(); if(selection && selection.rangeCount) noteSavedRange=selection.getRangeAt(0).cloneRange(); if(event && event.target?.tagName!=='INPUT') event.preventDefault(); }
        document.addEventListener('selectionchange', () => { const editor=document.getElementById('noteContent'), selection=window.getSelection(); if(editor && selection && selection.rangeCount && editor.contains(selection.anchorNode)) noteSavedRange=selection.getRangeAt(0).cloneRange(); });
        function noteRestoreSelection() { const editor=document.getElementById('noteContent'); editor.focus(); if(noteSavedRange){const selection=window.getSelection();selection.removeAllRanges();selection.addRange(noteSavedRange);} }
        function noteCommand(command) { noteRestoreSelection(); document.execCommand(command,false,null); }
        function noteFormatBlock(tag) { noteRestoreSelection(); document.execCommand('formatBlock',false,tag); }
        function noteFontSize(size) { noteRestoreSelection(); document.execCommand('fontSize',false,size); }
        function noteColor(command,color) { noteRestoreSelection(); document.execCommand(command,false,color); }
        function noteInsertLink() { const url=prompt('Masukkan alamat tautan (URL):'); if(!url)return; if(!/^(https?:|mailto:)/i.test(url))return showToast('Gunakan tautan http, https, atau email','danger'); noteRestoreSelection(); document.execCommand('createLink',false,url); }
        function noteInsertTable() { const rows=Math.max(1,Math.min(12,Number(prompt('Jumlah baris tabel?',3))||3)),cols=Math.max(1,Math.min(8,Number(prompt('Jumlah kolom?',3))||3)); let html='<table><tbody>'; for(let r=0;r<rows;r++){html+='<tr>';for(let c=0;c<cols;c++)html+=r===0?'<th>Judul</th>':'<td><br></td>';html+='</tr>';} html+='</tbody></table><p><br></p>'; noteRestoreSelection(); document.execCommand('insertHTML',false,html); }
        function noteSanitize(value='') { const raw=String(value||''); if(!/<[a-z][\s\S]*>/i.test(raw)) return raw.split(/\r?\n/).map(line=>`<p>${esc(line)||'<br>'}</p>`).join(''); const doc=new DOMParser().parseFromString(raw,'text/html'), allowed=new Set(['P','DIV','BR','H1','H2','H3','STRONG','B','EM','I','U','S','DEL','UL','OL','LI','BLOCKQUOTE','TABLE','THEAD','TBODY','TR','TH','TD','A','SPAN','FONT','HR']); const clean=node=>{[...node.childNodes].forEach(child=>{if(child.nodeType===1){if(!allowed.has(child.tagName)){child.replaceWith(...child.childNodes);return clean(node);} [...child.attributes].forEach(attr=>{const key=attr.name.toLowerCase();if(key==='style'){const rules=[],color=child.style.color,size=child.style.fontSize;if(color && /^(#[0-9a-f]{3,8}|rgb\(|rgba\(|[a-z]+$)/i.test(color))rules.push(`color:${color}`);if(size && /^\d{1,3}(\.\d+)?(px|pt|em|rem|%)$/i.test(size))rules.push(`font-size:${size}`);if(rules.length)child.setAttribute('style',rules.join(';'));else child.removeAttribute('style');}else if(child.tagName==='A'&&key==='href'&&/^(https?:|mailto:)/i.test(attr.value)){}else if(child.tagName==='FONT'&&key==='size'&&/^[1-7]$/.test(attr.value)){}else if(child.tagName==='FONT'&&key==='color'&&/^(#[0-9a-f]{3,8}|[a-z]+)$/i.test(attr.value)){}else child.removeAttribute(attr.name);});clean(child);}else if(child.nodeType!==3)child.remove();});}; clean(doc.body); return doc.body.innerHTML; }
        function notePreview(value='') {
            const doc=new DOMParser().parseFromString(noteSanitize(value),'text/html');
            doc.body.querySelectorAll('p,div,h1,h2,h3,li,td,th,blockquote,br,hr').forEach(el=>el.after(doc.createTextNode(' ')));
            return (doc.body.textContent||'').replace(/\s+/g,' ').trim();
        }
        let viewedNoteId=null;
        function getNote(id) { return notesData.find(n=>String(n.id)===String(id)); }
        function safeNoteLink(value) { return /^(https?:|mailto:)/i.test(String(value||'').trim()) ? String(value).trim() : ''; }
        function viewNote(id) {
            const n=getNote(id); if(!n)return;
            viewedNoteId=n.id;
            document.getElementById('noteReadTitle').textContent=n.title;
            document.getElementById('noteReadProject').textContent=projectName(n.project_id)+' · Tahun '+recordWorkYear(n,'note');
            document.getElementById('noteReadContent').innerHTML=noteSanitize(n.content);
            const link=document.getElementById('noteReadLink'), url=safeNoteLink(n.link_url);
            link.hidden=!url; if(url)link.href=url;else link.removeAttribute('href');
            const modal=document.getElementById('noteReadModal');modal.classList.add('active');
            modal.querySelector('.modal-body').scrollTop=0;
        }
        function editViewedNote() { closeModal('noteReadModal');editNote(viewedNoteId); }
        function noteFilename(note,ext) {
            const title=String(note.title||'Catatan').replace(/[<>:"/\\|?*\x00-\x1f]/g,'-').trim().replace(/[. ]+$/,'').slice(0,100)||'Catatan';
            return title+'.'+ext;
        }
        // Structure the entire saved note for export; the preview is never used.
        function noteExportBlocks(note) {
            const doc=new DOMParser().parseFromString(noteSanitize(note.content),'text/html');
            const out=[];
            const textOf=(el,trim=true)=>{
                const clone=el.cloneNode(true);
                clone.querySelectorAll('br').forEach(b=>b.replaceWith(doc.createTextNode('\n')));
                clone.querySelectorAll('p,div,li').forEach(b=>b.after(doc.createTextNode('\n')));
                return trim?(clone.textContent||'').trim():(clone.textContent||'');
            };
            const walk=parent=>{
                let buffer='';
                const flush=()=>{if(buffer.trim())out.push({kind:'p',text:buffer.trim()});buffer='';};
                [...parent.childNodes].forEach(node=>{
                    if(node.nodeType===3){buffer+=node.textContent;return;}
                    if(node.nodeType!==1)return;
                    const tag=node.tagName;
                    if(tag==='BR'){buffer+='\n';return;}
                    if(tag==='TABLE'){
                        flush();
                        const rows=[...node.querySelectorAll('tr')].map(r=>[...r.cells].map(c=>textOf(c)));
                        if(rows.length)out.push({kind:'table',rows,header:!!node.querySelector('tr th')});return;
                    }
                    if(tag==='UL'||tag==='OL'){
                        flush();[...node.children].filter(el=>el.tagName==='LI').forEach((li,i)=>out.push({kind:'list',text:(tag==='OL'?i+1+'. ':'• ')+textOf(li)}));return;
                    }
                    if(tag==='DIV' && node.querySelector('p,div,h1,h2,h3,table,ul,ol,blockquote')){flush();walk(node);return;}
                    if(/^(P|DIV|H[123]|BLOCKQUOTE|HR)$/.test(tag)){
                        flush();const text=tag==='HR'?'────────────────':textOf(node);if(text)out.push({kind:tag.toLowerCase(),text});return;
                    }
                    buffer+=textOf(node,false);
                });flush();
            };
            walk(doc.body);
            const url=safeNoteLink(note.link_url);
            if(url)out.push({kind:'p',text:'Tautan terkait: '+url});
            return out;
        }
        function downloadNotePdf(id) {
            const n=getNote(id);if(!n)return;
            if(!window.jspdf)return showToast('Pustaka PDF belum termuat. Coba muat ulang halaman.','danger');
            try{
                const pdf=new window.jspdf.jsPDF({unit:'mm',format:'a4'});
                const left=17,width=176,bottom=278;let y=19;
                const paragraph=(text,size=11,bold=false,indent=0)=>{
                    pdf.setFont('helvetica',bold?'bold':'normal');pdf.setFontSize(size);
                    const lineHeight=size*0.42+1;
                    const lines=pdf.splitTextToSize(String(text).replace(/\u2022/g,'-').replace(/─+/g,'--------------------'),width-indent);
                    lines.forEach(line=>{if(y+lineHeight>bottom){pdf.addPage();y=19;}pdf.text(line,left+indent,y);y+=lineHeight;});
                    y+=3;
                };
                paragraph(n.title,20,true);paragraph('Project: '+projectName(n.project_id)+' | Tahun '+recordWorkYear(n,'note'),10);y+=3;
                noteExportBlocks(n).forEach(b=>{
                    if(b.kind==='table' && typeof pdf.autoTable==='function'){
                        if(y+18>bottom){pdf.addPage();y=19;}
                        pdf.autoTable({startY:y,margin:{top:19,bottom:19,left,right:17},head:b.header?[b.rows[0]]:[],body:b.header?b.rows.slice(1):b.rows,styles:{font:'helvetica',fontSize:10,cellPadding:2.5,overflow:'linebreak'},headStyles:{fillColor:[38,52,74]},theme:'grid'});
                        y=pdf.lastAutoTable.finalY+6;
                    }else if(b.kind==='table'){b.rows.forEach(row=>paragraph(row.join(' | ')));}
                    else {const h=/^h[123]$/.test(b.kind);paragraph(b.text,h?({h1:16,h2:14,h3:12}[b.kind]):11,h,b.kind==='list'?4:0);}
                });
                const count=pdf.getNumberOfPages();
                for(let i=1;i<=count;i++){pdf.setPage(i);pdf.setFontSize(9);pdf.setFont('helvetica','normal');pdf.text('GAWEDEUI  •  '+i+' / '+count,193,288,{align:'right'});}
                pdf.save(noteFilename(n,'pdf'));
            }catch(e){showToast('Gagal membuat PDF: '+e.message,'danger');}
        }
        async function downloadNoteWord(id) {
            const n=getNote(id);if(!n)return;
            if(!window.JSZip)return showToast('Pustaka Word belum termuat. Coba muat ulang halaman.','danger');
            try{
                const xml=v=>String(v??'').replace(/[\x00-\x08\x0b\x0c\x0e-\x1f]/g,'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&apos;'}[c]));
                const paragraph=(value,size=22,bold=false,indent=0)=>`<w:p><w:pPr><w:spacing w:after="120" w:line="276" w:lineRule="auto"/><w:ind w:left="${indent}"/></w:pPr><w:r><w:rPr><w:rFonts w:ascii="Calibri" w:hAnsi="Calibri"/>${bold?'<w:b/>':''}<w:sz w:val="${size}"/></w:rPr>${String(value).split(/\r?\n/).map(t=>`<w:t xml:space="preserve">${xml(t)}</w:t>`).join('<w:br/>')}</w:r></w:p>`;
                const table=b=>{
                    const cols=Math.max(...b.rows.map(r=>r.length)),cellWidth=Math.floor(9500/cols);
                    return `<w:tbl><w:tblPr><w:tblW w:w="9500" w:type="dxa"/><w:tblBorders>${['top','left','bottom','right','insideH','insideV'].map(edge=>`<w:${edge} w:val="single" w:sz="4" w:color="BCC5D0"/>`).join('')}</w:tblBorders></w:tblPr><w:tblGrid>${Array.from({length:cols},()=>`<w:gridCol w:w="${cellWidth}"/>`).join('')}</w:tblGrid>${b.rows.map((r,i)=>`<w:tr>${b.header&&i===0?'<w:trPr><w:tblHeader/></w:trPr>':''}${Array.from({length:cols},(_,j)=>`<w:tc><w:tcPr><w:tcW w:w="${cellWidth}" w:type="dxa"/>${b.header&&i===0?'<w:shd w:fill="E5EAF0"/>':''}</w:tcPr>${paragraph(r[j]||'',20,b.header&&i===0)}</w:tc>`).join('')}</w:tr>`).join('')}</w:tbl>`;
                };
                const content=paragraph(n.title,40,true)+paragraph('Project: '+projectName(n.project_id)+' | Tahun '+recordWorkYear(n,'note'),20)+noteExportBlocks(n).map(b=>b.kind==='table'?table(b):paragraph(b.text,({h1:32,h2:28,h3:24}[b.kind]||22),/^h[123]$/.test(b.kind),b.kind==='list'?300:0)).join('');
                const zip=new window.JSZip();
                zip.file('[Content_Types].xml','<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>');
                zip.file('_rels/.rels','<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>');
                zip.file('word/document.xml',`<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>${content}<w:sectPr><w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:top="1134" w:right="1134" w:bottom="1134" w:left="1134" w:header="567" w:footer="567" w:gutter="0"/></w:sectPr></w:body></w:document>`);
                const blob=await zip.generateAsync({type:'blob',mimeType:'application/vnd.openxmlformats-officedocument.wordprocessingml.document'});
                const href=URL.createObjectURL(blob),a=document.createElement('a');a.href=href;a.download=noteFilename(n,'docx');document.body.appendChild(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(href),10000);
            }catch(e){showToast('Gagal membuat Word: '+e.message,'danger');}
        }
        function openNoteModal(projectId = '') { document.getElementById('noteWorkYear').value=selectedWorkYear; document.getElementById('noteId').value=''; document.getElementById('noteProject').value=projectId || ''; document.getElementById('noteTitle').value=''; document.getElementById('noteContent').innerHTML=''; document.getElementById('noteUrl').value=''; document.getElementById('noteModalTitle').innerText='Tambah Catatan'; noteSavedRange=null; document.getElementById('noteModal').classList.add('active'); setTimeout(()=>document.getElementById('noteTitle').focus(),50); }
        function editNote(id) { const n=notesData.find(x=>String(x.id)===String(id)); if(!n)return; document.getElementById('noteWorkYear').value=recordWorkYear(n,'note'); document.getElementById('noteId').value=n.id; document.getElementById('noteProject').value=n.project_id; document.getElementById('noteTitle').value=n.title; document.getElementById('noteContent').innerHTML=noteSanitize(n.content); document.getElementById('noteUrl').value=n.link_url || ''; document.getElementById('noteModalTitle').innerText='Edit Catatan'; noteSavedRange=null; document.getElementById('noteModal').classList.add('active'); }
        async function saveNote() {
            const id=document.getElementById('noteId').value,content=noteSanitize(document.getElementById('noteContent').innerHTML),work_year=Number(document.getElementById('noteWorkYear').value);
            const data={work_year,project_id:Number(document.getElementById('noteProject').value),title:document.getElementById('noteTitle').value.trim(),content,link_url:document.getElementById('noteUrl').value.trim()};
            if(!validWorkYear(work_year)||!data.project_id||!data.title||!notePreview(content))return showToast('Project, judul, isi catatan, dan tahun kerja wajib diisi','danger');
            const existing=allNotes.find(n=>String(n.id)===String(id));
            try{
                if(existing?._local){saveLocalRows('notes',localRows('notes').map(n=>String(n.id)===String(id)?{...n,...data}:n));showToast('Catatan lokal diperbarui (belum tersinkronisasi)','warning');}
                else{const r=id?await client.from('notes').update(data).eq('id',id).select('id').single():await client.from('notes').insert([data]).select('id').single();if(r.error||!r.data)throw r.error||new Error('Catatan tidak tersimpan');showToast('Catatan disimpan · Tahun '+work_year,'success');}
                closeModal('noteModal');await loadResources();if(currentProjectId)renderProjectResources(currentProjectId);
            }catch(e){showToast('Gagal menyimpan catatan: '+e.message,'danger');}
        }
        async function deleteNote(id) {
            if(!confirm('Hapus catatan ini?'))return;
            const n=allNotes.find(row=>String(row.id)===String(id));
            try{if(n?._local)saveLocalRows('notes',localRows('notes').filter(row=>String(row.id)!==String(id)));
            else{const r=await client.from('notes').delete().eq('id',id).select('id').single();if(r.error||!r.data)throw r.error||new Error('Catatan tidak terhapus');}
            await loadResources();if(currentProjectId)renderProjectResources(currentProjectId);}catch(e){showToast('Gagal menghapus catatan: '+e.message,'danger');}
        }
        async function getReportData() { return {projects:projectsForYear(),tasks:[...tasksCache,...archivedTasksCache.filter(t=>t.status==='done')],year:selectedWorkYear}; }
        async function loadReportSummary() { const {projects,tasks}=await getReportData(); document.getElementById('reportProjectCount').innerText=projects.length; document.getElementById('reportTaskCount').innerText=tasks.length; document.getElementById('reportDoneCount').innerText=tasks.filter(t=>t.status==='done').length; }
        async function downloadExcelReport() { const {projects,tasks,year}=await getReportData(); const projectRows=projects.map(p=>({Tahun:year,Project:p.name,Deskripsi:p.description||'',Status:'Aktif'})); const taskRows=tasks.map(t=>({Tahun:year,Task:t.title,Project:projects.find(p=>p.id==t.project_id)?.name||'-',Status:t.status,Deadline:t.deadline,Deskripsi:t.description||''})); const wb=XLSX.utils.book_new(); XLSX.utils.book_append_sheet(wb,XLSX.utils.json_to_sheet(projectRows),'Project'); XLSX.utils.book_append_sheet(wb,XLSX.utils.json_to_sheet(taskRows),'Task'); XLSX.writeFile(wb,`GAWEDEUI-Laporan-${year}-${new Date().toISOString().slice(0,10)}.xlsx`); }
        async function downloadPdfReport() { const {projects,tasks,year}=await getReportData(); if(!window.jspdf) return showToast('Pustaka PDF belum termuat. Periksa koneksi internet.','danger'); const {jsPDF}=window.jspdf; const pdf=new jsPDF(); const date=new Date().toLocaleDateString('id-ID'); pdf.setFontSize(18); pdf.text('GAWEDEUI - Laporan Tahun '+year,14,18); pdf.setFontSize(10); pdf.text(`Dibuat: ${date} | Project aktif: ${projects.length} | Task selesai: ${tasks.filter(t=>t.status==='done').length}`,14,25); pdf.autoTable({startY:32,head:[['Task','Project','Status','Deadline']],body:tasks.map(t=>[t.title,projects.find(p=>p.id==t.project_id)?.name||'-',t.status,t.deadline||'-']),styles:{fontSize:8},headStyles:{fillColor:[37,99,235]}}); pdf.save(`GAWEDEUI-Laporan-${year}-${new Date().toISOString().slice(0,10)}.pdf`); }
        function toggleNotifications(e) { if(e)e.stopPropagation(); document.getElementById('notificationDropdown').classList.toggle('open'); }
        function renderNotifications() { const today=localDate(),data=tasksCache; {const dueToday=data.filter(t=>t.status!=='done' && t.deadline===today);const overdue=data.filter(t=>t.status!=='done' && t.deadline && t.deadline<today);const items=[...dueToday.map(t=>({kind:'Hari ini',icon:'calendar-clock',color:'text-red-600 bg-red-50',text:t.title,sub:`Deadline hari ini · ${projectName(t.project_id)}`,project_id:t.project_id})),...overdue.map(t=>({kind:'Terlambat',icon:'alert-triangle',color:'text-red-600 bg-red-50',text:t.title,sub:`Deadline ${t.deadline} · ${projectName(t.project_id)}`,project_id:t.project_id})),...documentsData.slice(0,2).map(d=>({kind:'Dokumen',icon:'file-text',color:'text-brand-600 bg-brand-50',text:d.name,sub:projectName(d.project_id),project_id:d.project_id})),...notesData.slice(0,2).map(n=>({kind:'Catatan',icon:'sticky-note',color:'text-amber-600 bg-amber-50',text:n.title,sub:projectName(n.project_id),project_id:n.project_id}))];document.getElementById('notificationCount').innerText=dueToday.length?`${dueToday.length} deadline hari ini`:`${items.length} notifikasi`;const badge=document.getElementById('notificationBadge');badge.innerText=items.length;badge.classList.toggle('hidden',!items.length);document.getElementById('notificationList').innerHTML=items.length?items.map(i=>`<button onclick="openProject(${i.project_id});document.getElementById('notificationDropdown').classList.remove('open')" class="w-full text-left p-4 hover:bg-slate-50 flex gap-3"><span class="w-8 h-8 rounded-lg ${i.color} flex items-center justify-center shrink-0"><i data-lucide="${i.icon}" class="w-4 h-4"></i></span><span><b class="text-sm text-slate-800 block">${esc(i.text)}</b><span class="text-xs text-slate-500 block mt-1">${esc(i.kind)} · ${esc(i.sub)}</span></span></button>`).join(''):'<p class="p-6 text-center text-sm text-slate-500">Tidak ada notifikasi.</p>';lucide.createIcons();} }
        document.addEventListener('click', e => { const dropdown=document.getElementById('notificationDropdown'); if(dropdown && !dropdown.parentElement.contains(e.target)) dropdown.classList.remove('open'); });
        function closeModal(id) { document.getElementById(id).classList.remove('active'); }
        function showToast(message, type = 'success') {
            const container = document.getElementById('toastContainer'); const toast = document.createElement('div'); toast.className = `toast ${type}`;
            toast.textContent = message; container.appendChild(toast);
            setTimeout(() => toast.classList.add('show'), 10); setTimeout(() => { toast.classList.remove('show'); setTimeout(() => toast.remove(), 300); }, 3000);
        }
        async function restoreTask(id){
            try {await updateTaskRow(id,{archived:false,archived_at:null});showToast('Task dipulihkan','success');await refreshAll();}
            catch(e){showToast('Gagal memulihkan task: '+e.message,'danger');}
        }
        async function deleteForever(id){
            if(!confirm('Hapus permanen? Data tidak bisa dikembalikan.'))return;
            try{const r=await client.from('tasks').delete().eq('id',id).select('id').single();if(r.error||!r.data)throw r.error||new Error('Task tidak terhapus');showToast('Dihapus permanen','success');await refreshAll();}
            catch(e){showToast('Gagal menghapus: '+e.message,'danger');}
        }

        function toggleSidebar(){ document.getElementById("sidebar").classList.toggle("show"); document.getElementById("sidebarOverlay").classList.toggle("hidden"); }
