'use strict';
function validTime(value) {
    return typeof value==='string' && Number.isFinite(Date.parse(value)) && Date.parse(value)<=Date.now();
}
function vo(local,row,failed) {
    if(!row||!validTime(row.updatedAt))
        return failed||row ? local('Нет подтверждения VO','No VO confirmation') :
            local('Ожидание комплектации','Waiting for equipment');
    const when=new Date(row.updatedAt);
    const two=v=>('0'+v).slice(-2);
    const stamp=two(when.getDate())+'.'+two(when.getMonth()+1)+'.'+when.getFullYear()+
        ' '+two(when.getHours())+':'+two(when.getMinutes());
    const code=row.results['6U3']===true?'6U3':row.results['6WB']===true?'6WB':local('Нет опции','No option');
    let source=row.cached ? local('Кэш','Cache') : local('Прочитано','Read');
    if(failed||row.readFailed||row.error){
        source=row.origin==='disk'?local('Кэш, сбой','Cache, failed'):
            row.error&&row.readFailed===false&&!row.cached&&!failed?
            local('Сбой записи','Save failed'):local('Сбой, было','Read failed');
    }
    return code+' · '+source+' · '+stamp;
}
function panel(local,code){
    switch(code){
    case 'ready':return local('Слой принят · показ не подтверждён','Layer ready · display unconfirmed');
    case 'panel_busy':case 'busy':return local('Панель занята','Panel in use');
    case 'renderer_timeout':return local('Истекло ожидание панели','Panel timeout');
    case 'renderer_unavailable':case 'no_service':case 'renderer_disconnected':
        return local('Нет связи со службой','Service unavailable');
    case 'unsupported_panel':return local('Неизвестный тип панели','Unknown panel');
    default:return local('Нет подтверждения слоя','Layer unconfirmed');
    }
}
module.exports={vo,panel,validTime};
