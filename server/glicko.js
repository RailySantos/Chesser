// Glicko-1 (Glickman 1999), one game per rating period. q=ln10/400, g(RD)=1/sqrt(1+3q^2RD^2/pi^2),
// E=1/(1+10^(-g(RDj)(r-rj)/400)), d^2=1/(q^2 g^2 E(1-E)), r'=r+q/(1/RD^2+1/d^2)*g*(s-E), RD'=sqrt(1/(1/RD^2+1/d^2)).
const Q=Math.log(10)/400,C=34.6,MIN_RD=30,MAX_RD=350;
const g=rd=>1/Math.sqrt(1+3*Q*Q*rd*rd/(Math.PI*Math.PI));
const E=(r,rj,rdj)=>1/(1+Math.pow(10,-g(rdj)*(r-rj)/400));
const inflate=(rd,last,now=Date.now())=>Math.min(MAX_RD,Math.sqrt(rd*rd+C*C*Math.max(0,(now-last)/864e5))); // RD grows with inactivity (1 period = 1 day)
const prep=p=>({rating:p.rating,rd:inflate(p.rd,p.last||Date.now())});
function update(me,opp,s){const gj=g(opp.rd),e=E(me.rating,opp.rating,opp.rd),d2=1/(Q*Q*gj*gj*e*(1-e)),den=1/(me.rd*me.rd)+1/d2;
 return{rating:me.rating+Q/den*gj*(s-e),rd:Math.max(MIN_RD,Math.sqrt(1/den))}}
module.exports={update,E,g,inflate,prep,INIT:{rating:1500,rd:350}};
