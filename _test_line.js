// Test the problematic line in isolation
function escHTML(s) { return s; }
var memberNames = ['Alice', 'Bob', 'Charlie'];
var a = 0;
var avatarsHtml = '';
avatarsHtml+=`<div class="aw-avatar" title="${escHTML(memberNames[a])}" style="background:linear-gradient(135deg,${['#60a5fa,#34d399,#f472b6,#fbbf24'][a%4]},${['#3B82F6,#10B981,#EC4899,#F59E0B'][a%4]})" alt="${escHTML(memberNames[a])}">${memberNames[a].charAt(0)}</div>`;
console.log('OK');
