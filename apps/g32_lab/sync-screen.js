'use strict';

const pad=n=>('0'+n).slice(-2);
function acknowledged(at){
    if(!at)return 'Подтверждения ещё нет';
    const d=new Date(at);
    return pad(d.getDate())+'.'+pad(d.getMonth()+1)+'.'+d.getFullYear()+'   '+pad(d.getHours())+':'+pad(d.getMinutes());
}

// Keep the code in the open screen only. Only the current group reaches the renderer.
function create(sync){
    let active=false,code='',confirm=false,error='';
    function close(){active=false;code='';confirm=false;error='';}
    function open(){close();active=!!sync;}
    function act(key){
        if(!active)return;
        if(key==='syncBack')return close();
        const d=sync.status();
        error='';
        if(!d.paired){
            if(/^digit[0-9]$/.test(key)&&code.length<24)code+=key.slice(-1);
            if(key==='erase')code=code.slice(0,-1);
            if(key==='clear')code='';
            if(key==='pairMac'&&code.length===24){
                const saved=sync.pair(code);
                code='';
                if(!saved)error='Код не сохранён. Проверьте ввод и повторите.';
            }
            return;
        }
        code='';
        if(confirm){
            if(key==='cancelForget')confirm=false;
            if(key==='confirmForget'){
                confirm=false;
                if(!sync.forget())error='Не удалось удалить привязку.';
            }
        }else if(key==='forgetMac')confirm=true;
        else if(key===(d.enabled?'pauseSync':'resumeSync')&&!sync.enable(!d.enabled)){
            error='Не удалось изменить режим выгрузки.';
        }
    }
    function draw(u){
        const {txt,box,button,title,ink,aqua,muted,orange}=u;
        const d=sync.status();
        title('Выгрузка на Mac mini','Tailscale   ·   '+(!d.paired?'Настройка':d.enabled?'Включена':'На паузе'));
        if(!d.paired){
            box(40,122,765,374);
            txt('Вводите код только на стоянке',70,172,30,orange,705,'left',true);
            txt('Откройте «Код G32 Lab» на Mac. Введите 24 цифры здесь.',70,218,24,ink,705);
            txt('На Mac уйдут архив и новые данные, включая скорость и сиденья.',70,254,21,muted,705);
            const current=Math.min(5,Math.floor(code.length/4));
            for(let i=0;i<6;i++){
                const x=70+i*119,part=code.slice(i*4,i*4+4);
                box(x,279,108,63,i===current?'#143d46':'#08131f');
                txt(i<current?'****':(part+'----').slice(0,4),x+54,321,30,i===current?aqua:muted,96,'center',true);
            }
            txt(error||d.note||'Код нужно ввести один раз.',70,387,23,error?orange:muted,705);
            button('syncBack','Назад',70,410,238,63);
            txt('Введено   '+code.length+' из 24',770,452,23,muted,405,'right');
            for(let i=0;i<10;i++){
                const digit=String((i+1)%10);
                button('digit'+digit,digit,830+149*(i%5),122+94*Math.floor(i/5),134,81,'',code.length===24);
            }
            button('erase','Стереть цифру',830,310,357,81,'',!code);
            button('clear','Очистить',1203,310,357,81,'',!code);
            button('pairMac','Включить выгрузку',830,410,730,86,'main',code.length!==24);
            return;
        }
        if(confirm){
            box(40,122,1520,374);
            txt('Забыть Mac mini?',77,194,36,ink,1400,'left',true);
            txt('Lab остановит выгрузку и удалит очередь. Записей без подтверждения   '+d.pending,77,247,27,d.pending?orange:ink,1400);
            txt('Архив в автомобиле и полученная история на Mac останутся.',77,291,25,ink,1400);
            txt('Для повторного подключения потребуется код с Mac mini.',77,332,25,muted,1400);
            button('cancelForget','Отмена',77,377,665,82,'main');
            button('confirmForget','Забыть Mac mini',780,377,744,82,'stop');
            return;
        }
        box(40,122,963,374);
        txt('Последнее подтверждение с Mac',75,173,25,muted,882);
        txt(acknowledged(d.lastAt),75,229,37,d.lastAt?aqua:ink,882,'left',true);
        txt(error||d.note,75,278,25,error?orange:ink,882);
        ['В очереди','Утрачено','Повреждено'].forEach((label,i)=>{
            const x=75+301*i,n=[d.pending,d.lost,d.damaged][i];
            box(x,317,284,143,'#08131f');
            txt(label,x+22,360,23,muted,240);
            txt(n,x+22,431,43,i&&n?orange:ink,240,'left',true);
        });
        button('syncBack','К записи',1028,122,532,71);
        button(d.enabled?'pauseSync':'resumeSync',d.enabled?'Приостановить выгрузку':'Возобновить выгрузку',1028,208,532,71,d.enabled?'':'main');
        button('forgetMac','Забыть Mac mini',1028,294,532,71,'stop');
        txt('Пауза выгрузки не влияет на запись.',1028,423,23,muted,532);
        txt('Чтобы сменить код, забудьте Mac mini.',1028,464,23,muted,532);
    }
    return {active:()=>active,open,close,act,draw};
}
module.exports={create};
