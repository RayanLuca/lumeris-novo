import { useEffect, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { io } from 'socket.io-client';
import { token } from '../api';
export function useRealtime(){
 const qc=useQueryClient(); const [connected,setConnected]=useState(false);
 useEffect(()=>{
  const socket=io(import.meta.env.VITE_SOCKET_URL||'http://localhost:3001',{auth:{token:token()},transports:['websocket','polling']});
  socket.on('connect',()=>setConnected(true)); socket.on('disconnect',()=>setConnected(false));
  socket.on('resource:changed',(e:any)=>{qc.invalidateQueries({queryKey:['resource',e.resource]});qc.invalidateQueries({queryKey:['dashboard']});qc.invalidateQueries({queryKey:['audit']});qc.invalidateQueries({queryKey:['stock-balances']});if(e.resource==='users')qc.invalidateQueries({queryKey:['users']});});
  return()=>socket.disconnect();
 },[qc]); return connected;
}
