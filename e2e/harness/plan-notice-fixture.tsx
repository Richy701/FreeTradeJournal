import { createRoot } from 'react-dom/client';
import { BrowserRouter } from 'react-router-dom';
import { useState } from 'react';
import { PlanChangesDialog } from '@/components/plan-changes-dialog';
import { Dialog, DialogContent, DialogTitle, DialogDescription } from '@/components/ui/dialog';
import '@/index.css';
function Fixture() {
  const [blocked,setBlocked]=useState(new URLSearchParams(location.search).has('blocked'));
  return <BrowserRouter><PlanChangesDialog /><Dialog open={blocked} onOpenChange={setBlocked}><DialogContent><DialogTitle>Existing dialog</DialogTitle><DialogDescription>Existing task</DialogDescription><button onClick={()=>setBlocked(false)}>Finish existing task</button></DialogContent></Dialog></BrowserRouter>;
}
createRoot(document.getElementById('root')!).render(<Fixture />);
